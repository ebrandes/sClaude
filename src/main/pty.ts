import * as pty from '@lydell/node-pty'
import { existsSync, readFileSync, unlinkSync } from 'node:fs'
import { join } from 'node:path'
import type { TermEvent, TermSpec, TermStatus } from '../shared/types'
import { launchFor } from './agents'
import { readCockpit } from './cockpit'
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
  /** Tocou o sino (pede atenção): ao parar, fica "esperando você" até você digitar. */
  bell?: boolean
  /** Saída até aqui é eco do que você digitou (ou redesenho do resize): não conta como trabalho. */
  echoUntil: number
  /** Último Enter: o snapshot do cockpit atrasa até 3 s, então a saída logo depois vale. */
  enterAt: number
  /** Saída seguida que não é eco: começo e último pedaço (um intervalo > GAP_MS recomeça). */
  pendSince: number
  pendLast: number
  /** Claude: `busy` do cockpit se o snapshot é recente (< 10 s); undefined = sem snapshot. */
  snapBusy?: boolean
}

type Emit = (e: TermEvent) => void
type OnDone = (spec: TermSpec, ms: number) => void

const QUIET_MS = 1500
/** Trabalho mais longo que isso, ao parar, conta como "terminou" (dispara aviso). */
const DONE_AFTER_MS = 8000
/** Eco de tecla chega em poucos ms; o redesenho depois de um resize demora mais. */
const ECHO_MS = 150
const RESIZE_MS = 400
/** Sem o cockpit: saída contínua por tanto tempo (que não é eco) conta como trabalho. */
const SUSTAIN_MS = 600
const GAP_MS = 400
const ENTER_MS = 5000
const SNAP_FRESH_MS = 10_000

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
  async open(spec: TermSpec, cwd: string, cols: number, rows: number, resume?: string, restore = false, note?: string): Promise<void> {
    this.kill(spec.id)
    if (restore && !resume && spec.agent === 'claude' && spec.sessionId) resume = spec.sessionId
    const started = Date.now()
    const l = await launchFor(spec, resume, cwd)
    // antes do Claude desenhar: depois, uma linha de fora confundiria o redesenho dele
    if (note) this.emit({ id: spec.id, data: `\x1b[33m${note}\x1b[0m\r\n` })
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
    const live: Live = { spec, cwd, cols, rows, proc, status: 'idle', lastOut: 0, busySince: 0, buf: '', echoUntil: 0, enterAt: 0, pendSince: 0, pendLast: 0 }
    this.live.set(spec.id, live)
    if (l.shellCommand) setTimeout(() => proc.write(`${l.shellCommand}\r`), 400)
    if (l.missing) this.emit({ id: spec.id, data: `\r\n\x1b[33m${l.missing} não encontrado no PATH: abrindo um shell.\x1b[0m\r\n` })
    proc.onData(d => {
      live.buf += d
      const now = Date.now()
      if (live.status !== 'working') this.maybeWorking(live, now)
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
    const l = this.live.get(id)
    if (!l) return
    l.bell = false
    const now = Date.now()
    // Enter de verdade; Shift+Enter (\x1b\r) é só nova linha na caixa (eco)
    if (data.endsWith('\r') && !data.endsWith('\x1b\r')) l.enterAt = now
    else l.echoUntil = Math.max(l.echoUntil, now + ECHO_MS)
    l.proc.write(data)
  }

  /** O xterm ouviu o sino (o main não distingue o BEL do fim de um OSC). */
  bell(id: string): void {
    const l = this.live.get(id)
    if (l) l.bell = true
  }

  resize(id: string, cols: number, rows: number): void {
    const l = this.live.get(id)
    if (!l) return
    l.cols = cols
    l.rows = rows
    l.echoUntil = Math.max(l.echoUntil, Date.now() + RESIZE_MS)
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

  statusOf(id: string): TermStatus | undefined {
    return this.live.get(id)?.status
  }

  /** Reabre o terminal com outra configuração (troca de conta, Remote Control), continuando a conversa. */
  async restart(id: string, patch: Partial<TermSpec>, resume?: string, note?: string): Promise<TermSpec | undefined> {
    const l = this.live.get(id)
    if (!l) return undefined
    const spec = { ...l.spec, ...patch, prompt: undefined }
    await this.open(spec, l.cwd, l.cols, l.rows, resume, false, note)
    return spec
  }

  /** Claudes rodando com Remote Control (os encerrados não contam: o celular não os alcança). */
  remoteCount(): number {
    let n = 0
    for (const l of this.live.values()) if (l.spec.remote && l.spec.agent === 'claude' && l.status !== 'exited') n++
    return n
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

  /**
   * Saída com o terminal parado: eco de tecla e redesenho do resize não contam (o ponto piscava a
   * cada tecla). No Claude com snapshot recente vale o `busy` do cockpit (ver tick); a saída só
   * conta logo depois de um Enter, porque o snapshot atrasa. Sem cockpit: saída contínua.
   */
  private maybeWorking(l: Live, now: number): void {
    if (now < l.echoUntil) return
    if (now - l.pendLast > GAP_MS) l.pendSince = now
    l.pendLast = now
    const start = l.snapBusy !== undefined ? now - l.enterAt < ENTER_MS : now - l.pendSince >= SUSTAIN_MS
    if (!start) return
    l.busySince = l.snapBusy !== undefined ? now : l.pendSince
    this.setStatus(l, 'working')
  }

  private tick(): void {
    const now = Date.now()
    for (const l of this.live.values()) {
      if (l.spec.agent === 'claude') {
        const c = readCockpit(l.spec.id)
        l.snapBusy = c && now - c.at < SNAP_FRESH_MS ? c.busy : undefined
        if (l.snapBusy && l.status !== 'working' && l.status !== 'exited') {
          l.busySince = now
          this.setStatus(l, 'working')
        }
      }
      if (l.status === 'working' && now - l.lastOut > QUIET_MS && !l.snapBusy) {
        const ran = l.lastOut - l.busySince
        this.setStatus(l, l.bell ? 'waiting' : ran > DONE_AFTER_MS ? 'done' : 'idle')
        if (ran > DONE_AFTER_MS) this.onDone(l.spec, ran)
      }
      // sino curto (não chegou a "trabalhando"): também fica esperando você
      else if (l.bell && (l.status === 'idle' || l.status === 'done') && now - l.lastOut > QUIET_MS) this.setStatus(l, 'waiting')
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
