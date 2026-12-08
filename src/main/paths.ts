import { app } from 'electron'
import { appendFileSync, mkdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { Account } from '../shared/types'

/** Tudo que o sClaude guarda fica aqui (estado, imagens, limites, skills baixadas). */
// SCLAUDE_HOME: outra pasta de estado (testes, uma segunda instância sem mexer na principal)
export const SC_HOME = process.env.SCLAUDE_HOME || join(homedir(), '.sclaude')
mkdirSync(SC_HOME, { recursive: true })

export const IMAGES_DIR = join(SC_HOME, 'images')
mkdirSync(IMAGES_DIR, { recursive: true })
export const STATE_FILE = join(SC_HOME, 'state.json')

/** Pasta de login de cada conta do Claude: a = a de sempre, b = ~/.claude-b, as novas em SC_HOME/accounts/<id>. */
export const claudeConfigDir = (a: Account): string =>
  a === 'a' ? join(homedir(), '.claude') : a === 'b' ? join(homedir(), '.claude-b') : join(SC_HOME, 'accounts', a)

/** Pasta de resources/ que vai junto com o app (extraResources): no instalado fica ao lado do app.asar. */
const resourceDir = (name: string): string =>
  app.isPackaged ? join(process.resourcesPath, name) : join(app.getAppPath(), 'resources', name)

/** O plugin cockpit embutido (router, compactação, advisor, limites). */
export const cockpitDir = (): string => resourceDir('cockpit')

/** Ícones da janela e da bandeja (gerados de build/icon.svg por build/icons.mjs). */
export const iconPath = (file: string): string => join(resourceDir('icons'), file)

/** Registro simples para diagnosticar no computador do usuário (~/.sclaude/sclaude.log). */
export function log(line: string): void {
  try {
    appendFileSync(join(SC_HOME, 'sclaude.log'), `${new Date().toISOString()} ${line}\n`)
  } catch {
    /* sem disco: segue */
  }
}
