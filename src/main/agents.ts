import type { TermSpec } from '../shared/types'
import { accountEnv, linkProjects } from './accounts'
import { which } from './exec'
import { cockpitDir } from './paths'

export interface Launch {
  file: string
  args: string[]
  env: NodeJS.ProcessEnv
  /** Shell com um comando para digitar ao abrir (ex.: login do OpenCode). */
  shellCommand?: string
}

/** OpenCode sem perguntas de permissão (equivalente ao bypass do Claude). */
const OPENCODE_ALLOW = JSON.stringify({ permission: { edit: 'allow', bash: 'allow', webfetch: 'allow' } })

function shell(): Launch {
  if (process.platform === 'win32') return { file: 'powershell.exe', args: ['-NoLogo'], env: process.env }
  return { file: process.env.SHELL || '/bin/bash', args: ['-l'], env: process.env }
}

/** No Windows um .cmd/.ps1 precisa de um intérprete; o pty só abre executáveis de verdade. */
function viaWindowsShim(path: string, args: string[]): { file: string; args: string[] } {
  if (process.platform !== 'win32' || /\.exe$/i.test(path)) return { file: path, args }
  return { file: 'cmd.exe', args: ['/d', '/s', '/c', path, ...args] }
}

/** Como lançar o agente de um terminal. Sem o agente instalado, cai num shell e avisa. */
export async function launchFor(spec: TermSpec, resume?: string): Promise<Launch & { missing?: string }> {
  if (spec.agent === 'claude') {
    const path = await which('claude')
    if (!path) return { ...shell(), missing: 'claude' }
    const account = spec.account ?? 'a'
    linkProjects(account)
    const args = ['--plugin-dir', cockpitDir(), '--dangerously-skip-permissions']
    if (spec.model) args.push('--model', spec.model)
    if (resume) args.push('--resume', resume)
    else {
      if (spec.sessionId) args.push('--session-id', spec.sessionId)
      if (spec.prompt) args.push(spec.prompt)
    }
    const env = accountEnv(account, spec.id)
    if (spec.effort) env.CLAUDE_CODE_EFFORT_LEVEL = spec.effort
    return { ...viaWindowsShim(path, args), env }
  }
  if (spec.agent === 'opencode') {
    const path = await which('opencode')
    if (!path) return { ...shell(), missing: 'opencode' }
    const args: string[] = []
    if (spec.model) args.push('--model', spec.model)
    if (spec.prompt) args.push('--prompt', spec.prompt)
    return { ...viaWindowsShim(path, args), env: { ...process.env, OPENCODE_CONFIG_CONTENT: OPENCODE_ALLOW } }
  }
  return { ...shell(), shellCommand: spec.prompt }
}
