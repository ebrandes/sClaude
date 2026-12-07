export type Route = { tier: 'leve' | 'médio' | 'pesado'; model: string; effort: 'low' | 'medium' | 'high'; why: string }
export type Agent = { id: string; type: string; desc: string; model: string; status: 'rodando' | 'ok' | 'falhou' | 'parado'; startedAt: number; endedAt?: number }
export type Limit = { kind: string; percentUsed: number; resetsAt?: string }
export type Meter = { ctxPct?: number; ctxTokens?: number; window?: number; usd?: number; limits: Limit[] }
export type AdvisorState = { calls: number; last: string; fallbacks: number; busy: boolean }
export type Tree = { branch: string; dirty: boolean; changes: number; first: string; merged: boolean; isHere: boolean }
export type Turn = { startUsd: number; lastUsd: number }

declare module 'claude-code' {
  interface PluginState {
    cockpit: {
      theme: string
      routerOn: boolean
      route: Route | null
      model: string
      effort: string
      meter: Shaped<Meter>
      agents: Shaped<Agent[]>
      turn: Turn
      account: string
      trees: Shaped<Tree[]>
      advisor: Shaped<AdvisorState>
      tick: number
    }
  }
}
