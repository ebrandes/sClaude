import { readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { CockpitCtl, CockpitState, TermProgress } from '../shared/types'
import { SC_HOME } from './paths'

/**
 * Ponte com o plugin cockpit que roda dentro de cada Claude: ele grava o estado a cada 3 s em
 * `cockpit-<terminal>.json` e lê os pedidos em `cockpit-ctl-<terminal>.json` (e apaga).
 */
export function readCockpit(termId: string): CockpitState | null {
  try {
    return JSON.parse(readFileSync(join(SC_HOME, `cockpit-${termId}.json`), 'utf8')) as CockpitState
  } catch {
    return null
  }
}

/** Junta com um pedido ainda não lido, para dois cliques seguidos não se perderem. */
export function sendCockpit(termId: string, patch: CockpitCtl): void {
  const file = join(SC_HOME, `cockpit-ctl-${termId}.json`)
  let cur: CockpitCtl = {}
  try {
    cur = JSON.parse(readFileSync(file, 'utf8')) as CockpitCtl
  } catch {
    /* sem pedido pendente */
  }
  const submit = [...(cur.submit ?? []), ...(patch.submit ?? [])]
  const next: CockpitCtl = { ...cur, ...patch }
  if (submit.length) next.submit = submit
  writeFileSync(file, JSON.stringify(next))
}

/** Progresso que o agente grava pelo MCP do plugin (resources/cockpit/mcp/status.mjs). */
export function readStatus(termId: string): TermProgress | null {
  try {
    const s = JSON.parse(readFileSync(join(SC_HOME, `status-${termId}.json`), 'utf8')) as Omit<TermProgress, 'id'>
    return typeof s.text === 'string' && typeof s.at === 'number' ? { ...s, id: termId } : null
  } catch {
    return null
  }
}

/** Terminal novo ou fechado: um progresso velho não deixa a faixa presa. */
export function clearStatus(termId: string): void {
  rmSync(join(SC_HOME, `status-${termId}.json`), { force: true })
}
