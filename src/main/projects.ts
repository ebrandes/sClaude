import { readFileSync, renameSync, writeFileSync } from 'node:fs'
import type { AppState } from '../shared/types'
import { STATE_FILE } from './paths'

const EMPTY: AppState = { projects: [], theme: 'noite', account: 'a' }

export function loadState(): AppState {
  try {
    return { ...EMPTY, ...(JSON.parse(readFileSync(STATE_FILE, 'utf8')) as Partial<AppState>) }
  } catch {
    return { ...EMPTY }
  }
}

let pending: NodeJS.Timeout | undefined
let latest: AppState | undefined

/** Grava com atraso curto (o renderer manda o estado a cada mudança); escrita atômica. */
export function saveState(s: AppState): void {
  latest = s
  clearTimeout(pending)
  pending = setTimeout(flushState, 300)
}

export function flushState(): void {
  clearTimeout(pending)
  if (!latest) return
  const tmp = `${STATE_FILE}.tmp`
  writeFileSync(tmp, JSON.stringify(latest, null, 2))
  renameSync(tmp, STATE_FILE)
  latest = undefined
}
