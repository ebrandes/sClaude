/** Quem roda num terminal. `claude` usa uma das contas; `opencode` e `shell` não. */
export type AgentKind = 'claude' | 'opencode' | 'shell'
export type Account = 'a' | 'b'
export type Tier = 'leve' | 'padrao' | 'pesado'
export type Effort = 'low' | 'medium' | 'high' | 'xhigh'

/** Estado visível de um terminal: o ponto ao lado do nome. */
export type TermStatus = 'idle' | 'working' | 'waiting' | 'done' | 'exited'

export interface TermSpec {
  id: string
  title: string
  agent: AgentKind
  account?: Account
  model?: string
  effort?: Effort
  /** Primeira mensagem (Nova tarefa). Vai como argumento, não digitada. */
  prompt?: string
  /** Conversa do Claude deste terminal (UUID): reabrir o app continua de onde parou. */
  sessionId?: string
  /** Por que o orquestrador escolheu assim (mostrado no cabeçalho). */
  why?: string[]
}

export interface Project {
  id: string
  name: string
  path: string
  terms: TermSpec[]
}

export interface AppState {
  projects: Project[]
  activeProject?: string
  theme: string
  /** Conta preferida para novos terminais do Claude. */
  account: Account
  /** Abas (um terminal por vez) ou grade. */
  view?: 'tabs' | 'grid'
  /** Versão do visual: sobe quando o padrão muda, para migrar o estado salvo. */
  ui?: number
}

export interface LimitInfo {
  percent: number
  resetsAt: string | null
  at: number
}

export interface AccountInfo {
  id: Account
  loggedIn: boolean
  email?: string
  limit?: LimitInfo
}

export interface Environment {
  accounts: AccountInfo[]
  hasClaude: boolean
  hasOpencode: boolean
  opencodeLoggedIn: boolean
  skills: { count: number; updatedAt?: number; error?: string }
}

/** O que o orquestrador decidiu para uma tarefa, e por quê. */
export interface Plan {
  tier: Tier
  agent: AgentKind
  account?: Account
  model?: string
  effort?: Effort
  reasons: string[]
}

export interface TermEvent {
  id: string
  data?: string
  status?: TermStatus
  exitCode?: number
}
