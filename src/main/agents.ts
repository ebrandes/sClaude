import type { TermSpec } from '../shared/types'
import { accountEnv, linkProjects } from './accounts'
import { which } from './exec'
import { cockpitDir } from './paths'
import { existsSync, readFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'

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
