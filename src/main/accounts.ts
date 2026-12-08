import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, symlinkSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { Account, AccountInfo, LimitInfo } from '../shared/types'
import { run, which } from './exec'
import { SC_HOME, claudeConfigDir } from './paths'

export const DEFAULT_ACCOUNTS: Account[] = ['a', 'b']
/** Troca de conta ao passar desta % do limite semanal, se o usuário não escolheu outra. */
export const SWITCH_AT_DEFAULT = 90
/** Qualquer limite (5h ou semana) a partir daqui: conta cheia de verdade. */
const HARD_FULL = 97

/** Contas listadas no app (o estado é do renderer; o main recebe a lista a cada gravação). */
let ids: Account[] = DEFAULT_ACCOUNTS
export const accountIds = (): Account[] => ids
export function setAccountIds(list: { id: Account }[] | undefined): void {
  const next = (list ?? []).map(a => a.id).filter(id => /^[a-z0-9]+$/.test(id))
  ids = next.length ? next : DEFAULT_ACCOUNTS
}

/** % semanal escolhida (prefs.autoSwitchAt); o main atualiza a cada gravação do estado. */
let switchAt = SWITCH_AT_DEFAULT
export const switchAtPref = (): number => switchAt
export function setSwitchAt(n: number | undefined): void {
  switchAt = typeof n === 'number' && n >= 1 && n <= 100 ? n : SWITCH_AT_DEFAULT
}

/** Ambiente de uma conta: a pasta de login e o que o cockpit precisa para gravar os limites e trocar de conta. */
export function accountEnv(a: Account, termId?: string): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env, SUPER_CLAUDE_HOME: SC_HOME, SUPER_CLAUDE_ACCOUNT: a, SUPER_CLAUDE_AUTO: '1', SCLAUDE_SWITCH_AT: String(switchAt) }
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

/** A conta vê as conversas das outras (link para a pasta da conta a): o --resume atravessa contas. */
export function sharesProjects(a: Account): boolean {
  if (a === 'a') return true
  try {
    return realpathSync(join(claudeConfigDir(a), 'projects')) === realpathSync(join(claudeConfigDir('a'), 'projects'))
  } catch {
    return false
  }
}

/** Conta nova: próxima letra livre (c, d, …) cuja pasta ainda não existe; cria a pasta e o link das conversas. */
export function createAccount(taken: Account[]): { id: Account; dir: string } {
  const id = 'cdefghijklmnopqrstuvwxyz'.split('').find(c => !taken.includes(c) && !existsSync(claudeConfigDir(c)))
  if (!id) throw new Error('sem letra livre para conta nova')
  linkProjects(id)
  return { id, dir: claudeConfigDir(id) }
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

/** Desconecta a conta (`claude auth logout` na pasta dela): as outras contas e as conversas ficam. */
export async function logoutAccount(a: Account): Promise<{ ok: boolean; error?: string }> {
  const claude = await which('claude')
  if (!claude) return { ok: false, error: 'claude não encontrado no PATH' }
  const r = await run(claude, ['auth', 'logout'], { env: accountEnv(a), timeoutMs: 20_000 })
  if (r.code === 0) return { ok: true }
  return { ok: false, error: (r.stderr || r.stdout).trim() || `saiu com código ${r.code}` }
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

/** Último uso que o cockpit gravou para a conta (o pior limite: 5h ou semana; e o semanal à parte). */
export function readLimit(a: Account): LimitInfo | undefined {
  try {
    const l = JSON.parse(readFileSync(join(SC_HOME, `limits-${a}.json`), 'utf8')) as LimitInfo
    const gone = (iso: string | null | undefined): boolean => !!iso && Date.parse(iso) < Date.now()
    // limite já resetado não conta
    return { ...l, percent: gone(l.resetsAt) ? 0 : l.percent, weekly: l.weekly === undefined ? undefined : gone(l.weeklyResetsAt) ? 0 : l.weekly }
  } catch {
    return undefined
  }
}

/** % semanal (arquivo antigo sem o semanal: o pior limite). */
export const weekPct = (l: LimitInfo | undefined): number => (l ? (l.weekly ?? l.percent) : 0)

/** Acima do limite escolhido (semanal) ou com qualquer limite praticamente cheio. */
export const overLimit = (l: LimitInfo | undefined, at: number): boolean => !!l && (weekPct(l) >= at || l.percent >= HARD_FULL)

/**
 * Limite de cada conta. Contas com o mesmo login (mesmo e-mail) dividem a mesma cota: vale o registro
 * mais recente entre elas, senão uma conta sem registro pareceria livre.
 */
function limitsByAccount(list: Account[], emails: Map<Account, string | undefined>): Map<Account, LimitInfo | undefined> {
  const own = new Map(list.map(id => [id, readLimit(id)] as const))
  const out = new Map<Account, LimitInfo | undefined>()
  for (const id of list) {
    const e = emails.get(id)
    const same = e ? list.filter(x => emails.get(x) === e) : [id]
    out.set(id, same.map(x => own.get(x)).filter((l): l is LimitInfo => !!l).sort((x, y) => y.at - x.at)[0])
  }
  return out
}

export async function accountsInfo(): Promise<AccountInfo[]> {
  const list = accountIds()
  const emails = new Map(list.map(id => [id, accountEmail(id)] as const))
  const limits = limitsByAccount(list, emails)
  return Promise.all(
    list.map(async id => {
      const loggedIn = await isLoggedIn(id)
      // sem login o e-mail do .claude.json não vale (ex.: sClaude aberto de dentro de outro Claude herda
      // CLAUDE_CODE_USER_EMAIL e a pasta nova grava esse e-mail antes de qualquer login)
      return { id, loggedIn, email: loggedIn ? emails.get(id) : undefined, limit: limits.get(id), dir: claudeConfigDir(id) }
    })
  )
}

/**
 * Login gravado, sem chamar o claude: e-mail no .claude.json e o arquivo de credenciais
 * (no Mac as credenciais ficam no chaveiro, então vale só o e-mail).
 */
const hasLogin = (a: Account): boolean => !!accountEmail(a) && (process.platform === 'darwin' || existsSync(join(claudeConfigDir(a), '.credentials.json')))

/** Pastas de conta com login que não estão na lista (tiradas antes): o modal de contas oferece trazer de volta. */
export function unlistedAccounts(): { id: Account; email?: string }[] {
  let extra: string[] = []
  try {
    extra = readdirSync(join(SC_HOME, 'accounts'))
  } catch {
    // sem contas novas ainda
  }
  const listed = accountIds()
  return ['a', 'b', ...extra]
    .filter(id => /^[a-z0-9]+$/.test(id) && !listed.includes(id) && existsSync(claudeConfigDir(id)) && hasLogin(id))
    .map(id => ({ id, email: accountEmail(id) }))
}

/**
 * Conta com folga para receber um terminal que está em `from`: com login (gravado na pasta, sem chamar
 * o claude), outro e-mail (mesmo login = mesma cota, trocar não adianta) e abaixo do limite. A menos usada.
 */
export function freeAccount(from: Account, at: number): { id: Account; weekly: number } | undefined {
  const list = accountIds().includes(from) ? accountIds() : [...accountIds(), from]
  const emails = new Map(list.map(id => [id, accountEmail(id)] as const))
  const limits = limitsByAccount(list, emails)
  const mine = emails.get(from)
  return list
    .filter(id => id !== from && hasLogin(id) && emails.get(id) !== mine && !overLimit(limits.get(id), at))
    .map(id => ({ id, weekly: weekPct(limits.get(id)) }))
    .sort((x, y) => x.weekly - y.weekly)[0]
}

/** Limite da conta para decidir uma troca (com o registro de quem tem o mesmo login). */
export function limitOf(a: Account): LimitInfo | undefined {
  const list = accountIds().includes(a) ? accountIds() : [...accountIds(), a]
  return limitsByAccount(list, new Map(list.map(id => [id, accountEmail(id)] as const))).get(a)
}

/**
 * Conta de um Claude novo: a preferida, a menos que esteja no limite de troca da semana; aí a com
 * folga (freeAccount). Sem nenhuma com folga, fica a preferida. `why` vai para a barra de estado.
 */
export function pickAccount(preferred: Account, at: number): { account: Account; why: string } {
  const used = Math.round(weekPct(limitOf(preferred)))
  if (!overLimit(limitOf(preferred), at)) return { account: preferred, why: `conta ${preferred} (preferida): ${used}% da semana` }
  const to = freeAccount(preferred, at)
  if (!to) return { account: preferred, why: `conta ${preferred} em ${used}% da semana e nenhuma outra com folga` }
  return { account: to.id, why: `conta ${to.id} (${Math.round(to.weekly)}% da semana): a preferida ${preferred} está em ${used}%` }
}
