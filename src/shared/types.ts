/** Quem roda num terminal. `claude` usa uma das contas; `opencode` e `shell` não. */
export type AgentKind = 'claude' | 'opencode' | 'shell'
/** Id de uma conta do Claude: 'a' e 'b' são as de sempre; as novas ganham c, d… (pasta em SC_HOME/accounts). */
export type Account = string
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
  /** Modelo escolhido à mão (!opus, ajuste no modal): o router do cockpit não troca por mensagem. */
  pinned?: boolean
  /** Fixado pelo usuário (estrela; filtro "só fixados"). */
  fav?: boolean
  archived?: boolean
  /** Renomeado à mão: o título automático (tarefa atual) não sobrescreve. */
  titleManual?: boolean
  /** Quantas vezes foi aberto/focado e quando por último (lista de frequentes). */
  uses?: number
  lastUsed?: number
}

export interface Project {
  id: string
  name: string
  path: string
  terms: TermSpec[]
  /** Site do projeto (botão de globo). */
  url?: string
}

export interface Prefs {
  favOnly?: boolean
  /** Troca de conta sozinha ao passar desta % do limite semanal (padrão 90). */
  autoSwitchAt?: number
  voiceKey?: 'ctrl+alt' | 'ctrl+win'
  /** Enter depois de transcrever. */
  voiceEnter?: boolean
  cursor?: 'bar' | 'block' | 'underline'
  /** Painel lateral do cockpit (direita) aberto. */
  cockpitPanel?: boolean
}

/** Mensagem agendada para um terminal (guardada no main). */
export interface Scheduled {
  id: string
  termId: string
  text: string
  at: number
}

export interface AppState {
  projects: Project[]
  activeProject?: string
  theme: string
  /** Conta preferida para novos terminais do Claude. */
  account: Account
  /** Contas listadas (padrão a e b). Tirar da lista não apaga a pasta de login. */
  accounts?: { id: Account; label?: string }[]
  /** Abas (um terminal por vez) ou grade. */
  view?: 'tabs' | 'grid'
  /** Versão do visual: sobe quando o padrão muda, para migrar o estado salvo. */
  ui?: number
  prefs?: Prefs
  scheduled?: Scheduled[]
}

/** Um cartão do painel de atividade: terminou, esperando você, erro. */
export interface ActivityItem {
  id: string
  at: number
  termId: string
  projectId?: string
  kind: 'done' | 'waiting' | 'error' | 'status'
  title: string
  detail?: string
  read?: boolean
}

export interface LimitInfo {
  /** O pior limite (5h ou semana). */
  percent: number
  resetsAt: string | null
  at: number
  /** Só o semanal (arquivos antigos não têm: vale `percent`). */
  weekly?: number
  weeklyResetsAt?: string | null
}

export interface AccountInfo {
  id: Account
  loggedIn: boolean
  email?: string
  limit?: LimitInfo
  /** Pasta de login (CLAUDE_CONFIG_DIR). */
  dir: string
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
  /** Terminais do projeto e, se servir, um Claude parado para receber a tarefa (id). */
  overview?: TermOverview[]
  reuse?: string
}

/** O que o plugin cockpit conta de um terminal do Claude (ver main/cockpit.ts). */
export interface CockpitState {
  at: number
  model: string
  effort: string
  routerOn: boolean
  /** `hold`: o cache estava quente, então repetiu o modelo/esforço do último pedido. */
  route: { tier: string; model: string; effort: string; why: string; hold?: { model: string; effort?: string | number } } | null
  meter: { ctxPct?: number; ctxTokens?: number; window?: number; usd?: number; limits: { kind: string; percentUsed: number; resetsAt?: string }[] }
  lastUsd: number
  /** Tokens de contexto a partir dos quais o cockpit compacta sozinho; 0 = desligado. */
  autoCompactAt: number
  lastCompactAt: number
  compactPending: string
  /** Mensagens esperando o turno atual acabar. */
  queued?: string[]
  busy: boolean
  /** Última mensagem enviada (digitada ou da fila) e quando: vira o título da aba. */
  task?: string
  taskAt?: number
  /** Fim do último turno do Claude e por quê (answer | aborted | refusal | error). */
  doneAt?: number
  doneReason?: string
  /** O mesmo que o painel do plugin mostra. */
  account?: string
  advisor?: { calls: number; last: string; fallbacks: number; busy: boolean }
  trees?: { branch: string; dirty: boolean; changes: number; first: string; merged: boolean; isHere: boolean }[]
  agents?: { id: string; type: string; desc: string; model: string; status: 'rodando' | 'ok' | 'falhou' | 'parado'; startedAt: number; endedAt?: number }[]
  cache?: CockpitCache
  /** Últimas compactações (até 5), de qualquer origem: manual, auto, plugin, precompute, cockpit, pedido. */
  compactions?: { at: number; trigger: string; before?: number; after?: number }[]
  /** O que a compactação automática vai fazer, em texto. */
  compactPlan?: string
  /** Cache frio com o contexto acima do limite: compactar antes da próxima mensagem sai mais barato. */
  coldHint?: string
  /** Onde a compactação do próprio Claude entra, em tokens (ausente se desligada). */
  engineAutoAt?: number
  /** Sem conexão: a fila espera (pedido do sClaude via `hold`). */
  hold?: boolean
}

/** Cache do prompt do loop principal. Campos ausentes = sem leitura (não inventa). */
export interface CockpitCache {
  warm?: boolean
  ttlMs?: number
  /** Quando o cache expira se nada o ler antes. */
  warmUntil?: number
  lastRequestAt?: number
  /** Tokens que a próxima mensagem regrava se o cache estiver frio. */
  recacheTokens?: number
  missCauses?: string[]
  /** Somas dos passos do último turno: lidos do cache, gravados no cache, novos (sem cache). */
  lastTurn?: { read: number; write: number; input: number }
  /** % dos tokens de entrada lidos do cache desde que este Claude abriu. */
  sessionHitPct?: number
}

/** Pedidos do sClaude ao cockpit. */
export interface CockpitCtl {
  routerOn?: boolean
  autoCompactAt?: number
  compact?: boolean
  /** Enviar quando o Claude ficar parado, em ordem. */
  submit?: string[]
  clearQueue?: boolean
  /** Sem conexão: a fila não envia até voltar a `false`. */
  hold?: boolean
  /** % do limite semanal em que o cockpit pede outra conta. */
  switchAt?: number
}

/** Progresso que o agente conta pelas ferramentas MCP status_update / status_done. */
export interface TermProgress {
  id: string
  text: string
  pct?: number
  done: boolean
  at: number
}

/** Conexão com a API (ping a cada ~20 s). */
export interface NetState {
  online: boolean
  /** Última verificação (ms). */
  at: number
}

/** Um terminal do projeto, como o orquestrador o vê antes de decidir. */
export interface TermOverview {
  id: string
  title: string
  agent: AgentKind
  model?: string
  account?: Account
  status: TermStatus
  /** Tokens de contexto (snapshot do cockpit), se houver. */
  ctxTokens?: number
}

/** Voz: se dá para transcrever aqui e, se não, por quê. */
export interface VoiceInfo {
  ok: boolean
  reason?: string
  /** Nome do modelo do whisper em uso (ex.: ggml-small-q5_1). */
  model?: string
}

/** Idioma do ditado: `pt` é português do Brasil; `auto` deixa o whisper descobrir. */
export type VoiceLang = 'pt' | 'en' | 'es' | 'auto'

export interface TranscribeOpts {
  lang: VoiceLang
  /** Texto definitivo (busca em feixe, mais precisa) ou prévia enquanto você fala (rápida). */
  final: boolean
}

export interface TermEvent {
  id: string
  data?: string
  status?: TermStatus
  exitCode?: number
}
