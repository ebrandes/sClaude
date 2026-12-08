import { readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ActivityItem } from '../shared/types'
import { SC_HOME } from './paths'

/** Painel de atividade: cartões "terminou", "esperando você", "erro", guardados em SC_HOME/activity.json. */
const FILE = join(SC_HOME, 'activity.json')
const MAX = 300

let items: ActivityItem[] = load()

function load(): ActivityItem[] {
  try {
    const v = JSON.parse(readFileSync(FILE, 'utf8')) as ActivityItem[]
    return Array.isArray(v) ? v : []
  } catch {
    return []
  }
}

let pending: NodeJS.Timeout | undefined
function save(): void {
  clearTimeout(pending)
  pending = setTimeout(() => {
    const tmp = `${FILE}.tmp`
    writeFileSync(tmp, JSON.stringify(items))
    renameSync(tmp, FILE)
  }, 300)
}

/** Mais novo primeiro. */
export const listActivity = (): ActivityItem[] => items

export function addActivity(a: Omit<ActivityItem, 'id' | 'at'>): ActivityItem {
  const item: ActivityItem = { ...a, id: `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, at: Date.now() }
  items = [item, ...items].slice(0, MAX)
  save()
  return item
}

/** Marca como lidos (todos, sem ids). */
export function readActivity(ids?: string[]): void {
  const set = ids ? new Set(ids) : null
  items = items.map(i => (!set || set.has(i.id) ? { ...i, read: true } : i))
  save()
}
