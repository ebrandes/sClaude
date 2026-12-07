import type { TermSpec } from '../shared/types'
import { accountEnv, linkProjects } from './accounts'
import { which } from './exec'
import { cockpitDir } from './paths'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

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

/**
 * No Windows o pty só abre executáveis de verdade. Um .cmd do npm passa pelo cmd.exe, que
 * estraga argumentos com espaço e aspas (a tarefa): então roda o script JS direto no node.
 */
async function viaWindowsShim(path: string, args: string[]): Promise<{ file: string; args: string[] }> {
  if (process.platform !== 'win32' || /\.exe$/i.test(path)) return { file: path, args }
  const dir = dirname(path)
  try {
    const cmd = readFileSync(path, 'utf8')
    const js = /"%(?:~dp0|dp0%)\\?([^"%]+\.(?:m?js))"/i.exec(cmd)?.[1]
    const node = existsSync(join(dir, 'node.exe')) ? join(dir, 'node.exe') : await which('node')
    if (js && node && existsSync(join(dir, js))) return { file: node, args: [join(dir, js), ...args] }
  } catch {
    /* lê o .cmd como der */
  }
  return { file: process.env.ComSpec || 'cmd.exe', args: ['/d', '/c', path, ...args] }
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
