import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { CostRow } from '../shared/types'
import { SC_HOME } from './paths'

/**
 * Livro de custos: soma, por dia, projeto e conta, o que o cockpit mede (meter.usd é o total da
 * conversa aberta). Guarda só o que cada leitura somou ao anterior; a primeira leitura de um
 * terminal só fixa o ponto de partida (o que veio antes não é nosso para contar).
 */
const FILE = join(SC_HOME, 'costs.json')
const KEEP_DAYS = 120

let rows: Record<string, number> = {}
let loaded = false
let dirty = false
const last = new Map<string, number>()

function load(): void {
  if (loaded) return
  loaded = true
  try {
    if (existsSync(FILE)) rows = (JSON.parse(readFileSync(FILE, 'utf8')) as { rows?: Record<string, number> }).rows ?? {}
  } catch {
    rows = {}
  }
}

const dayOf = (t = Date.now()): string => {
  const d = new Date(t)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/** Uma leitura do total da conversa. Total menor que o anterior = conversa nova (reabriu): conta tudo. */
export function trackCost(termId: string, total: number | undefined, project: string, account: string): void {
  if (total === undefined || !Number.isFinite(total)) return
  load()
  const prev = last.get(termId)
  last.set(termId, total)
  if (prev === undefined) return
  const delta = total >= prev ? total - prev : total
  if (delta <= 0) return
  const key = `${dayOf()}|${project}|${account}`
  rows[key] = (rows[key] ?? 0) + delta
  dirty = true
}

export function forgetCost(termId: string): void {
  last.delete(termId)
}

export function flushCosts(): void {
  if (!dirty) return
  dirty = false
  const cut = dayOf(Date.now() - KEEP_DAYS * 86_400_000)
  for (const k of Object.keys(rows)) if (k.slice(0, 10) < cut) delete rows[k]
  try {
    writeFileSync(FILE, JSON.stringify({ rows }))
  } catch {
    /* tenta de novo na próxima */
  }
}

export function costRows(): CostRow[] {
  load()
  return Object.entries(rows).map(([k, usd]) => {
    const [day = '', project = '', account = ''] = k.split('|')
    return { day, project, account, usd }
  })
}
