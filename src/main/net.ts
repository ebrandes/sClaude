import { net } from 'electron'
import type { NetState } from '../shared/types'

/**
 * Conexão: um HEAD na API da Anthropic a cada ~20 s. Qualquer resposta HTTP = online; erro de rede
 * ou 5 s sem resposta = offline. O renderer avisa na hora quando o sistema perde a rede.
 * SCLAUDE_PING_URL troca o endereço (testes).
 */
const URL = process.env.SCLAUDE_PING_URL || 'https://api.anthropic.com'
const EVERY_MS = 20_000
const TIMEOUT_MS = 5_000

let cur: NetState | null = null
let onChange: (s: NetState, prev: NetState | null) => void = () => undefined
let checking: Promise<void> | null = null

/** Mensagens agendadas e a fila do cockpit leem isto: sem conexão, nada sai. */
export const isOnline = (): boolean => cur?.online !== false
export const netState = (): NetState | null => cur

function set(online: boolean): void {
  const prev = cur
  cur = { online, at: Date.now() }
  onChange(cur, prev)
}

/** Verifica agora (uma por vez). */
export function checkNet(): Promise<void> {
  checking ??= net
    .fetch(URL, { method: 'HEAD', signal: AbortSignal.timeout(TIMEOUT_MS), cache: 'no-store' })
    .then(
      () => set(true),
      () => set(false)
    )
    .finally(() => {
      checking = null
    })
  return checking
}

/** O sistema disse que caiu (evento `offline` do navegador): vale na hora, sem esperar o ping. */
export const markOffline = (): void => set(false)

export function watchNet(fn: (s: NetState, prev: NetState | null) => void): void {
  onChange = fn
  void checkNet()
  setInterval(() => void checkNet(), EVERY_MS)
}
