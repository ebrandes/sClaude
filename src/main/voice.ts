import { execFile } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, readdirSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { cpus, homedir, tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import type { TranscribeOpts, VoiceInfo } from '../shared/types'
import { which } from './exec'
import { SC_HOME, log } from './paths'

/**
 * Voz local: grava no app, transcreve com o whisper.cpp nesta máquina e digita no terminal.
 * Reaproveita o whisper e o modelo do TalkFlowBy quando ele está instalado; senão procura
 * em ~/.sclaude/whisper e ~/.sclaude/models, ou em SCLAUDE_WHISPER / SCLAUDE_WHISPER_MODEL.
 */
const isWin = process.platform === 'win32'
const exe = (n: string): string => (isWin ? `${n}.exe` : n)

function binDirs(): string[] {
  const dirs = [join(SC_HOME, 'whisper')]
  if (isWin) {
    const local = process.env.LOCALAPPDATA ?? join(homedir(), 'AppData', 'Local')
    dirs.push(join(local, 'Programs', 'TalkFlowBy', 'resources', 'bin'), join(homedir(), 'projects', 'TalkFlowBy', 'resources', 'bin'))
  } else if (process.platform === 'darwin') {
    dirs.push('/Applications/TalkFlowBy.app/Contents/Resources/bin')
  }
  return dirs
}

function modelDirs(): string[] {
  const dirs = [join(SC_HOME, 'models')]
  if (isWin) dirs.push(join(process.env.APPDATA ?? join(homedir(), 'AppData', 'Roaming'), 'TalkFlowBy', 'models'))
  else if (process.platform === 'darwin') dirs.push(join(homedir(), 'Library', 'Application Support', 'TalkFlowBy', 'models'))
  else dirs.push(join(homedir(), '.config', 'TalkFlowBy', 'models'))
  return dirs
}

/**
 * O whisper de GPU (Vulkan) é um executável inteiro, mas na pasta do TalkFlowBy ele carrega as
 * DLLs do whisper de CPU que estão ao lado e quebra na largada (GGML_ASSERT). Numa pasta só dele
 * funciona, e é umas 3x mais rápido: então roda uma cópia em ~/.sclaude/whisper-gpu.
 */
function isolatedGpu(src: string): string {
  const dir = join(SC_HOME, 'whisper-gpu')
  const dst = join(dir, basename(src))
  try {
    if (!existsSync(dst) || statSync(dst).size !== statSync(src).size) {
      mkdirSync(dir, { recursive: true })
      copyFileSync(src, dst)
    }
    return dst
  } catch {
    return src
  }
}

/** O whisper de GPU primeiro (Windows, Vulkan), com o de CPU de reserva. */
async function binaries(): Promise<string[]> {
  const out: string[] = []
  if (process.env.SCLAUDE_WHISPER && existsSync(process.env.SCLAUDE_WHISPER)) out.push(process.env.SCLAUDE_WHISPER)
  for (const d of binDirs()) {
    const gpu = join(d, exe('whisper-cli-gpu'))
    if (existsSync(gpu)) out.push(d === join(SC_HOME, 'whisper') ? gpu : isolatedGpu(gpu))
    if (existsSync(join(d, exe('whisper-cli')))) out.push(join(d, exe('whisper-cli')))
  }
  const onPath = await which('whisper-cli')
  if (onPath) out.push(onPath)
  return [...new Set(out)]
}

/** O maior modelo até 1 GB: mais preciso sem ficar lento para frases curtas. */
function model(): string | null {
  if (process.env.SCLAUDE_WHISPER_MODEL && existsSync(process.env.SCLAUDE_WHISPER_MODEL)) return process.env.SCLAUDE_WHISPER_MODEL
  const found: { path: string; size: number }[] = []
  for (const d of modelDirs()) {
    try {
      for (const f of readdirSync(d)) {
        if (!/^ggml-.*\.bin$/i.test(f)) continue
        const size = statSync(join(d, f)).size
        if (size < 1_000_000_000) found.push({ path: join(d, f), size })
      }
    } catch {
      /* pasta não existe */
    }
  }
  return found.sort((a, b) => b.size - a.size)[0]?.path ?? null
}

export async function voiceInfo(): Promise<VoiceInfo> {
  if ((await binaries()).length === 0) return { ok: false, reason: 'whisper-cli não encontrado (instale o TalkFlowBy ou ponha o whisper-cli em ~/.sclaude/whisper)' }
  const m = model()
  if (!m) return { ok: false, reason: 'nenhum modelo ggml-*.bin (baixe um em ~/.sclaude/models, ex.: ggml-small-q5_1.bin)' }
  return { ok: true, model: basename(m, '.bin') }
}

/** O whisper de GPU que já quebrou nesta máquina fica de fora (lembrado entre aberturas do app). */
const GPU_BROKEN = join(SC_HOME, 'whisper-gpu-falhou')
let gpuBroken = existsSync(GPU_BROKEN)

function runWhisper(bin: string, args: string[]): Promise<{ ok: boolean; out: string; err: string }> {
  return new Promise(resolve => {
    execFile(bin, args, { cwd: dirname(bin), windowsHide: true, timeout: 120_000, maxBuffer: 4 * 1024 * 1024 }, (err, stdout, stderr) =>
      resolve({ ok: !err, out: String(stdout), err: String(stderr) })
    )
  })
}

/**
 * Contexto inicial: puxa o whisper para o português do Brasil e para o vocabulário de quem
 * programa (sem ele, "Claude" vira "cloud" e termos técnicos saem aportuguesados).
 */
const PROMPTS: Partial<Record<TranscribeOpts['lang'], string>> = {
  pt: 'Olá, Claude. Vamos ajustar o código do projeto: o terminal, o commit, o deploy e os testes.',
  en: 'Hi Claude. Let us fix the code in this project: the terminal, the commit, the deploy and the tests.'
}

/** WAV 16 kHz mono (o renderer já grava assim) → texto. */
export async function transcribe(wavBase64: string, opts: TranscribeOpts = { lang: 'pt', final: true }): Promise<string> {
  const bins = (await binaries()).filter(b => !(gpuBroken && /gpu/i.test(b)))
  const m = model()
  if (bins.length === 0 || !m) throw new Error((await voiceInfo()).reason ?? 'voz indisponível')
  const file = join(tmpdir(), `sclaude-voz-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.wav`)
  writeFileSync(file, Buffer.from(wavBase64, 'base64'))
  const lang = process.env.SCLAUDE_VOICE_LANG || opts.lang || 'pt'
  const threads = String(Math.max(2, Math.min(8, cpus().length - 1)))
  // prévia: gulosa, rápida; texto final: busca em feixe, como o TalkFlowBy (bem mais preciso)
  const decode = opts.final ? ['-bs', '5', '-bo', '5'] : ['-bs', '1', '-bo', '1']
  const prompt = PROMPTS[lang as TranscribeOpts['lang']]
  const args = ['-m', m, '-f', file, '-l', lang, '-t', threads, '-mc', '0', '-nt', '-np', ...decode, ...(prompt ? ['--prompt', prompt] : [])]
  try {
    for (const bin of bins) {
      const r = await runWhisper(bin, args)
      if (r.ok) return dropEcho(clean(r.out), prompt)
      log(`whisper falhou (${bin}): ${r.err.slice(-400)}`)
      if (/gpu/i.test(bin)) {
        gpuBroken = true
        try {
          writeFileSync(GPU_BROKEN, r.err.slice(-400))
        } catch {
          /* só um lembrete */
        }
      }
    }
    throw new Error('o whisper falhou; detalhes em ~/.sclaude/sclaude.log')
  } finally {
    try {
      unlinkSync(file)
    } catch {
      /* temporário */
    }
  }
}

/**
 * A primeira execução do whisper de GPU compila os shaders (uns 10 s): faz isso ao abrir o app,
 * com 1 s de silêncio, para o primeiro ditado já sair rápido.
 */
export async function warmVoice(): Promise<void> {
  if (gpuBroken || !(await voiceInfo()).ok) return
  const silence = Buffer.alloc(44 + 32000)
  silence.write('RIFF', 0)
  silence.writeUInt32LE(36 + 32000, 4)
  silence.write('WAVEfmt ', 8)
  silence.writeUInt32LE(16, 16)
  silence.writeUInt16LE(1, 20)
  silence.writeUInt16LE(1, 22)
  silence.writeUInt32LE(16000, 24)
  silence.writeUInt32LE(32000, 28)
  silence.writeUInt16LE(2, 32)
  silence.writeUInt16LE(16, 34)
  silence.write('data', 36)
  silence.writeUInt32LE(32000, 40)
  await transcribe(silence.toString('base64'), { lang: 'pt', final: false }).catch(() => undefined)
}

/** No silêncio o whisper às vezes repete o contexto inicial: isso não é fala. */
function dropEcho(text: string, prompt?: string): string {
  if (!prompt) return text
  const norm = (s: string): string => s.toLowerCase().replace(/[^\p{L}\p{N} ]/gu, '').trim()
  return norm(text) && norm(prompt).includes(norm(text)) ? '' : text
}

/** Tira marcas do whisper ([BLANK_AUDIO], (música)…) e junta as linhas. */
export function clean(out: string): string {
  return out
    .split(/\r?\n/)
    .map(l => l.replace(/\[[^\]]*\]|\([^)]*\)/g, '').trim())
    .filter(Boolean)
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim()
}
