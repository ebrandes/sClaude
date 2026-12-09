import type { TermSpec } from '../shared/types'
import { accountEnv, linkProjects } from './accounts'
import { which } from './exec'
import { SC_HOME, cockpitDir } from './paths'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'

export interface Launch {
  file: string
  args: string[]
  env: NodeJS.ProcessEnv
  /** Shell com um comando para digitar ao abrir (ex.: login do OpenCode). */
  shellCommand?: string
}

/**
 * Regra do sClaude para todo Claude aberto aqui: usar as skills (mattpocock/skills, mantidas em dia
 * por skills.ts) em vez de só tê-las instaladas. Vai por arquivo (sem problema de aspas/quebra de
 * linha no Windows) e é regravada a cada abertura, então mudar o texto vale para o próximo terminal.
 */
const SKILLS_RULE = `# sClaude: skills are mandatory
The skills installed in this environment (the mattpocock/skills set: tdd, diagnosing-bugs, code-review, codebase-design, domain-modeling, grilling, prototype, research, pr, and the rest) are the default way of working, not an option.
- Before you plan, build, fix, review or design anything, check the skill list and invoke every skill whose description matches the task, by calling the Skill tool first.
- New feature or bug fix: use tdd. Something broken, failing or slow: use diagnosing-bugs first. Finished a change: use code-review. Writing a PR body: use pr. Vague or risky plan: use grilling.
- Do not skip a matching skill because the task looks small. Do not claim a skill was used if you did not call it.
- If no skill matches, say so in one short line and continue.
- The skills are refreshed by the sClaude app (git pull, at most once an hour). Never edit them in place.

# sClaude: quality gate and token discipline
- After any turn that changed code, run the project's own checks before saying it is done: the typecheck, lint and test scripts that exist in package.json (or the equivalent for the stack). If one fails, fix it and run it again; report the real output, never "should work".
- Before calling a long or multi-step task done, and before a large plan, call the advisor tool once. If the same error appears twice, call it before trying a third fix.
- Keep tokens low: read only the files you need (search first, then read the relevant range), do not re-read a file you just edited, do not paste large outputs back, and prefer one precise command over several exploratory ones.
- When the context is large and the conversation changes topic, suggest /compact instead of carrying dead context.
`

function rulesFile(): string | undefined {
  try {
    mkdirSync(SC_HOME, { recursive: true })
    const f = join(SC_HOME, 'rules.md')
    writeFileSync(f, SKILLS_RULE)
    return f
  } catch {
    return undefined
  }
}

/** OpenCode sem perguntas de permissão (equivalente ao bypass do Claude). */
const OPENCODE_ALLOW = JSON.stringify({ permission: { edit: 'allow', bash: 'allow', webfetch: 'allow' } })

function shell(): Launch {
  if (process.platform === 'win32') return { file: 'powershell.exe', args: ['-NoLogo'], env: process.env }
  return { file: process.env.SHELL || '/bin/bash', args: ['-l'], env: process.env }
}

/**
 * No Windows o pty só abre executáveis de verdade. Um .cmd do npm passa pelo cmd.exe, que
 * estraga argumentos com espaço e aspas e corta tudo depois da primeira quebra de linha
 * (a tarefa): então abre direto o que o .cmd chamaria, o .exe nativo do Claude Code
 * (versões novas) ou o script JS no node (versões antigas).
 */
async function viaWindowsShim(path: string, args: string[]): Promise<{ file: string; args: string[] }> {
  if (process.platform !== 'win32' || /\.exe$/i.test(path)) return { file: path, args }
  const dir = dirname(path)
  try {
    const cmd = readFileSync(path, 'utf8')
    const target = /"%(?:~dp0|dp0%)\\?([^"%]+\.(?:m?js|exe))"/i.exec(cmd)?.[1]
    if (target && existsSync(join(dir, target))) {
      if (/\.exe$/i.test(target)) return { file: join(dir, target), args }
      const node = existsSync(join(dir, 'node.exe')) ? join(dir, 'node.exe') : await which('node')
      if (node) return { file: node, args: [join(dir, target), ...args] }
    }
  } catch {
    /* lê o .cmd como der */
  }
  // último recurso: o cmd.exe não carrega quebra de linha num argumento
  return { file: process.env.ComSpec || 'cmd.exe', args: ['/d', '/c', path, ...args.map(a => a.replace(/\r?\n/g, ' '))] }
}

/**
 * Nome da sessão no Remote Control: pasta · terminal. Só letras, números e pontuação simples
 * (no último recurso do Windows o argumento passa pelo cmd.exe, que leria & | < > ^ %).
 */
export function remoteName(cwd: string, title: string): string {
  const clean = (s: string): string => s.replace(/[^\p{L}\p{N} ._,:()\-]+/gu, ' ').replace(/\s+/g, ' ').trim()
  const name = [clean(basename(cwd)), clean(title)].filter(Boolean).join(' - ')
  return (name || 'sclaude').slice(0, 60).trim()
}

/** Como lançar o agente de um terminal. Sem o agente instalado, cai num shell e avisa. */
export async function launchFor(spec: TermSpec, resume?: string, cwd = ''): Promise<Launch & { missing?: string }> {
  if (spec.agent === 'claude') {
    const path = await which('claude')
    if (!path) return { ...shell(), missing: 'claude' }
    const account = spec.account ?? 'a'
    linkProjects(account)
    // login: o próprio Claude abre o navegador e grava as credenciais na pasta da conta
    if (spec.login) return { ...(await viaWindowsShim(path, ['auth', 'login'])), env: accountEnv(account) }
    const args = ['--plugin-dir', cockpitDir(), '--dangerously-skip-permissions']
    const rules = rulesFile()
    if (rules) args.push('--append-system-prompt-file', rules)
    if (spec.model) args.push('--model', spec.model)
    if (spec.remote) args.push('--remote-control', remoteName(cwd, spec.title))
    if (resume) args.push('--resume', resume)
    else {
      if (spec.sessionId) args.push('--session-id', spec.sessionId)
      if (spec.prompt) args.push(spec.prompt)
    }
    const env = accountEnv(account, spec.id)
    if (spec.effort) env.CLAUDE_CODE_EFFORT_LEVEL = spec.effort
    if (spec.pinned) env.SCLAUDE_ROUTER = 'off'
    return { ...(await viaWindowsShim(path, args)), env }
  }
  if (spec.agent === 'opencode') {
    const path = await which('opencode')
    if (!path) return { ...shell(), missing: 'opencode' }
    const args: string[] = []
    if (spec.model) args.push('--model', spec.model)
    if (spec.prompt) args.push('--prompt', spec.prompt)
    return { ...(await viaWindowsShim(path, args)), env: { ...process.env, OPENCODE_CONFIG_CONTENT: OPENCODE_ALLOW } }
  }
  return { ...shell(), shellCommand: spec.prompt }
}
