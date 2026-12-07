import { existsSync, mkdirSync, readFileSync, symlinkSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { Account, AccountInfo, LimitInfo } from '../shared/types'
import { run, which } from './exec'
import { SC_HOME, claudeConfigDir } from './paths'

export const ACCOUNTS: Account[] = ['a', 'b']

/** Ambiente de uma conta: a pasta de login e o que o cockpit precisa para gravar os limites. */
export function accountEnv(a: Account, termId?: string): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env, SUPER_CLAUDE_HOME: SC_HOME, SUPER_CLAUDE_ACCOUNT: a, SUPER_CLAUDE_AUTO: '1' }
  if (termId) env.SCLAUDE_TERM_ID = termId
  if (a === 'a') delete env.CLAUDE_CONFIG_DIR
  else env.CLAUDE_CONFIG_DIR = claudeConfigDir(a)
  return env
}

/**
 * As contas compartilham a pasta de conversas, para uma sessão continuar na outra conta (--resume).
 * Link no Mac/Linux, junction no Windows (não pede admin).
 */
export function linkProjects(a: Account): void {
  if (a === 'a') return
  const shared = join(claudeConfigDir('a'), 'projects')
  const mine = join(claudeConfigDir(a), 'projects')
  mkdirSync(shared, { recursive: true })
  mkdirSync(claudeConfigDir(a), { recursive: true })
  if (!existsSync(mine)) {
    try {
      symlinkSync(shared, mine, process.platform === 'win32' ? 'junction' : 'dir')
    } catch {
      /* sem link: a conta b só não continua conversas da a */
    }
  }
}

export async function isLoggedIn(a: Account): Promise<boolean> {
  const claude = await which('claude')
  if (!claude) return false
  const r = await run(claude, ['auth', 'status'], { env: accountEnv(a), timeoutMs: 15_000 })
  if (r.code !== 0) return false
  try {
    return (JSON.parse(r.stdout) as { loggedIn?: boolean }).loggedIn !== false
  } catch {
    return !/not logged in|não/i.test(r.stdout)
  }
}

/** E-mail da conta, do arquivo de configuração que o Claude grava no login. */
export function accountEmail(a: Account): string | undefined {
  const file = a === 'a' ? join(homedir(), '.claude.json') : join(claudeConfigDir(a), '.claude.json')
  try {
    return (JSON.parse(readFileSync(file, 'utf8')) as { oauthAccount?: { emailAddress?: string } }).oauthAccount?.emailAddress
  } catch {
    return undefined
  }
}

/** Último uso que o cockpit gravou para a conta (o pior limite: 5h ou semana). */
export function readLimit(a: Account): LimitInfo | undefined {
  try {
    const l = JSON.parse(readFileSync(join(SC_HOME, `limits-${a}.json`), 'utf8')) as LimitInfo
    // limite já resetado não conta
    if (l.resetsAt && Date.parse(l.resetsAt) < Date.now()) return { ...l, percent: 0 }
    return l
  } catch {
    return undefined
  }
}

export async function accountsInfo(): Promise<AccountInfo[]> {
  return Promise.all(ACCOUNTS.map(async id => ({ id, loggedIn: await isLoggedIn(id), email: accountEmail(id), limit: readLimit(id) })))
}
