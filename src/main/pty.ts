import * as pty from '@lydell/node-pty'
import { existsSync, readFileSync, unlinkSync } from 'node:fs'
import { join } from 'node:path'
import type { TermEvent, TermSpec, TermStatus } from '../shared/types'
import { launchFor } from './agents'
import { SC_HOME, log } from './paths'

interface Live {
  spec: TermSpec
  cwd: string
  cols: number
  rows: number
  proc: pty.IPty
  status: TermStatus
  lastOut: number
  busySince: number
  buf: string
  flush?: NodeJS.Timeout
}

type Emit = (e: TermEvent) => void
type OnDone = (spec: TermSpec, ms: number) => void

const QUIET_MS = 1500
/** Trabalho mais longo que isso, ao parar, conta como "terminou" (dispara aviso). */
const DONE_AFTER_MS = 8000

/** Terminais vivos. Junta a saída em quadros de ~16 ms e deduz o estado pela atividade. */
export class Terms {
  private live = new Map<string, Live>()
  private timer: NodeJS.Timeout

  constructor(private emit: Emit, private onDone: OnDone, private onSwitch: (id: string, sid: string) => void) {
    this.timer = setInterval(() => this.tick(), 500)
  }

  /**
   * `restore`: o app reabriu; continua a conversa do terminal. Se ela não existe
   * (o terminal nunca recebeu mensagem), o claude sai na hora e abrimos um novo.
   */
  async open(spec: TermSpec, cwd: string, cols: number, rows: number, resume?: string, restore = false): Promise<void> {
    this.kill(spec.id)
    if (restore && !resume && spec.agent === 'claude' && spec.sessionId) resume = spec.sessionId
    const started = Date.now()
    const l = await launchFor(spec, resume)
    log(`abrir ${spec.id} ${spec.agent}: ${l.file} ${JSON.stringify(l.args)} em ${cwd}`)
    let proc: pty.IPty
    try {
      proc = pty.spawn(l.file, l.args, { name: 'xterm-256color', cols, rows, cwd, env: { ...l.env, TERM: 'xterm-256color', COLORTERM: 'truecolor' } as Record<string, string> })
    } catch (err) {
      log(`falhou ${spec.id}: ${String(err)}`)
      this.emit({ id: spec.id, data: `\r\n\x1b[31mNão consegui abrir ${l.file}:\r\n${String(err)}\x1b[0m\r\n` })
      this.emit({ id: spec.id, status: 'exited' })
      return
    }
    const live: Live = { spec, cwd, cols, rows, proc, status: 'idle', lastOut: 0, busySince: 0, buf: '' }
    this.live.set(spec.id, live)
    if (l.shellCommand) setTimeout(() => proc.write(`${l.shellCommand}\r`), 400)
    if (l.missing) this.emit({ id: spec.id, data: `\r\n\x1b[33m${l.missing} não encontrado no PATH: abrindo um shell.\x1b[0m\r\n` })
    proc.onData(d => {
      live.buf += d
      const now = Date.now()
      if (live.status !== 'working') {
        live.busySince = now
        this.setStatus(live, 'working')
      }
      live.lastOut = now
      live.flush ??= setTimeout(() => {
        live.flush = undefined
        const data = live.buf
        live.buf = ''
        this.emit({ id: spec.id, data })
      }, 16)
    })
    // nada na tela em 15 s: mostra o comando, para dar para entender o que travou
    setTimeout(() => {
      if (this.live.get(spec.id) === live && live.lastOut === 0) this.emit({ id: spec.id, data: `\x1b[2m(sem resposta ainda de ${l.file}; log em ~/.sclaude/sclaude.log)\x1b[0m\r\n` })
    }, 15_000)
    proc.onExit(({ exitCode }) => {
      log(`saiu ${spec.id}: ${exitCode}`)
      if (this.live.get(spec.id) !== live) return
      if (resume && exitCode !== 0 && Date.now() - started < 6000) {
        this.emit({ id: spec.id, data: '\r\n\x1b[2msem conversa para continuar: abrindo uma nova\x1b[0m\r\n' })
        void this.open({ ...spec, prompt: undefined }, cwd, live.cols, live.rows)
        return
      }
      this.setStatus(live, 'exited')
      this.emit({ id: spec.id, exitCode })
    })
  }

  write(id: string, data: string): void {
    this.live.get(id)?.proc.write(data)
  }

  resize(id: string, cols: number, rows: number): void {
    const l = this.live.get(id)
    if (!l) return
    l.cols = cols
    l.rows = rows
    try {
      l.proc.resize(Math.max(2, cols), Math.max(2, rows))
    } catch {
      /* já saiu */
    }
  }

  kill(id: string): void {
    const l = this.live.get(id)
    if (!l) return
    this.live.delete(id)
    try {
      l.proc.kill()
    } catch {
      /* já saiu */
    }
  }

  has(id: string): boolean {
    return this.live.has(id)
  }

  specOf(id: string): TermSpec | undefined {
    return this.live.get(id)?.spec
  }

  /** Reabre o terminal com outra configuração (troca de conta), continuando a conversa. */
  async restart(id: string, patch: Partial<TermSpec>, resume?: string): Promise<TermSpec | undefined> {
    const l = this.live.get(id)
    if (!l) return undefined
    const spec = { ...l.spec, ...patch, prompt: undefined }
    await this.open(spec, l.cwd, l.cols, l.rows, resume)
    return spec
  }

  dispose(): void {
    clearInterval(this.timer)
    for (const id of [...this.live.keys()]) this.kill(id)
  }

  private setStatus(l: Live, s: TermStatus): void {
    if (l.status === s) return
    l.status = s
    this.emit({ id: l.spec.id, status: s })
  }

  private tick(): void {
    const now = Date.now()
    for (const l of this.live.values()) {
      if (l.status === 'working' && now - l.lastOut > QUIET_MS) {
        const ran = l.lastOut - l.busySince
        this.setStatus(l, ran > DONE_AFTER_MS ? 'done' : 'idle')
        if (ran > DONE_AFTER_MS) this.onDone(l.spec, ran)
      }
      // o cockpit pediu troca de conta (limite cheio) para este terminal
      const sw = join(SC_HOME, `switch-${l.spec.id}`)
      if (existsSync(sw)) {
        const sid = readFileSync(sw, 'utf8').split('\n')[0]?.trim() ?? ''
        try {
          unlinkSync(sw)
        } catch {
          /* outro tick já leu */
        }
        if (sid) this.onSwitch(l.spec.id, sid)
      }
    }
  }
}
