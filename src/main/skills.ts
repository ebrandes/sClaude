import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Account } from '../shared/types'
import { accountIds } from './accounts'
import { run, which } from './exec'
import { SC_HOME, claudeConfigDir } from './paths'

/**
 * mattpocock/skills sempre atual: ao abrir, `git pull` (no máximo 1x por hora) e cópia
 * para a pasta skills/ de cada conta. Só mexe em pastas marcadas como nossas;
 * uma skill do usuário com o mesmo nome fica intacta.
 */
const REPO = 'https://github.com/mattpocock/skills.git'
const DIR = join(SC_HOME, 'mattpocock-skills')
const STAMP = join(SC_HOME, 'skills-sync.json')
const MARK = '.sclaude-managed'
const SKIP = new Set(['in-progress'])
const EVERY_MS = 60 * 60 * 1000

export interface SkillsState {
  count: number
  updatedAt?: number
  error?: string
}

function readStamp(): SkillsState {
  try {
    return JSON.parse(readFileSync(STAMP, 'utf8')) as SkillsState
  } catch {
    return { count: 0 }
  }
}

/** skills/<categoria>/<nome>/SKILL.md (e também skills/<nome>/SKILL.md, se o repo mudar). */
function findSkills(root: string): { name: string; dir: string }[] {
  const out: { name: string; dir: string }[] = []
  const walk = (dir: string, depth: number): void => {
    if (depth > 2) return
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      if (!e.isDirectory() || e.name.startsWith('.') || SKIP.has(e.name)) continue
      const p = join(dir, e.name)
      if (existsSync(join(p, 'SKILL.md'))) out.push({ name: e.name, dir: p })
      else walk(p, depth + 1)
    }
  }
  const base = join(root, 'skills')
  if (existsSync(base)) walk(base, 0)
  return out
}

function install(a: Account, skills: { name: string; dir: string }[]): void {
  const cfg = claudeConfigDir(a)
  if (!existsSync(cfg)) return
  const target = join(cfg, 'skills')
  mkdirSync(target, { recursive: true })
  const names = new Set(skills.map(s => s.name))
  for (const s of skills) {
    const dst = join(target, s.name)
    if (existsSync(dst) && !existsSync(join(dst, MARK))) continue // do usuário
    rmSync(dst, { recursive: true, force: true })
    cpSync(s.dir, dst, { recursive: true })
    writeFileSync(join(dst, MARK), 'sClaude: cópia de mattpocock/skills, sobrescrita a cada atualização\n')
  }
  // removidas do repo: sai também
  for (const e of readdirSync(target, { withFileTypes: true })) {
    if (e.isDirectory() && !names.has(e.name) && existsSync(join(target, e.name, MARK))) rmSync(join(target, e.name), { recursive: true, force: true })
  }
}

export async function syncSkills(force = false): Promise<SkillsState> {
  const last = readStamp()
  if (!force && last.updatedAt && Date.now() - last.updatedAt < EVERY_MS && existsSync(DIR)) return last
  const git = await which('git')
  if (!git) return { ...last, error: 'git não encontrado' }
  const r = existsSync(join(DIR, '.git'))
    ? await run(git, ['-C', DIR, 'pull', '--ff-only', '--depth', '1'], { timeoutMs: 60_000 })
    : await run(git, ['clone', '--depth', '1', REPO, DIR], { timeoutMs: 120_000 })
  if (r.code !== 0 && !existsSync(join(DIR, 'skills'))) return { ...last, error: r.stderr.trim().split('\n').pop() || 'falha no git' }
  const skills = findSkills(DIR)
  for (const a of accountIds()) {
    try {
      install(a, skills)
    } catch {
      /* conta sem pasta ou sem permissão */
    }
  }
  const state: SkillsState = { count: skills.length, updatedAt: Date.now(), error: r.code !== 0 ? 'sem rede: usando a cópia local' : undefined }
  writeFileSync(STAMP, JSON.stringify(state))
  return state
}

export function skillsState(): SkillsState {
  const s = readStamp()
  if (!s.count && existsSync(DIR)) {
    try {
      if (statSync(DIR).isDirectory()) s.count = findSkills(DIR).length
    } catch {
      /* ignora */
    }
  }
  return s
}
