import { execFile } from 'node:child_process'

export interface ExecResult {
  code: number
  stdout: string
  stderr: string
}

/** Roda um comando sem shell e nunca lança: o código de saída diz se deu certo. */
export function run(cmd: string, args: string[], opts: { cwd?: string; env?: NodeJS.ProcessEnv; timeoutMs?: number; input?: string } = {}): Promise<ExecResult> {
  // Windows: só .cmd/.bat precisam de shell. Com shell o Node não põe aspas no caminho, e
  // "C:\Program Files\Git\...\git.exe" quebrava em 'C:\Program' (as skills nunca atualizavam).
  const viaShell = process.platform === 'win32' && /\.(cmd|bat)$/i.test(cmd)
  const q = (x: string): string => (viaShell && /[\s&()^%!]/.test(x) ? `"${x}"` : x)
  return new Promise(resolve => {
    const child = execFile(
      q(cmd),
      args.map(q),
      { cwd: opts.cwd, env: opts.env ?? process.env, timeout: opts.timeoutMs ?? 30_000, maxBuffer: 8 * 1024 * 1024, windowsHide: true, shell: viaShell },
      (err, stdout, stderr) => {
        const code = err ? (typeof (err as { code?: unknown }).code === 'number' ? ((err as { code: number }).code) : 1) : 0
        resolve({ code, stdout: String(stdout), stderr: String(stderr) })
      }
    )
    if (opts.input !== undefined) {
      child.stdin?.end(opts.input)
    }
  })
}

const found = new Map<string, string | null>()

/** Caminho completo de um executável no PATH, ou null. No Windows acha .exe/.cmd. */
export async function which(name: string): Promise<string | null> {
  if (found.has(name)) return found.get(name) ?? null
  const r = process.platform === 'win32' ? await run('where', [name]) : await run('/bin/sh', ['-lc', `command -v ${name}`])
  const all = r.code === 0 ? r.stdout.split(/\r?\n/).map(l => l.trim()).filter(Boolean) : []
  // no Windows o `where` lista também o script sem extensão do npm, que não executa: prefere .exe, depois .cmd
  const path = process.platform === 'win32' ? (all.find(p => /\.exe$/i.test(p)) ?? all.find(p => /\.(cmd|bat)$/i.test(p)) ?? null) : (all[0] ?? null)
  found.set(name, path)
  return path
}
