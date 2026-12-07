import { readdirSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { IMAGES_DIR } from './paths'

const KEEP_MS = 7 * 24 * 60 * 60 * 1000

/** Grava a imagem colada/anotada e devolve o caminho que vai como @caminho para o agente. */
export function saveImage(base64Png: string): string {
  const name = `img-${new Date().toISOString().replace(/[:.]/g, '-')}.png`
  const file = join(IMAGES_DIR, name)
  writeFileSync(file, Buffer.from(base64Png.replace(/^data:image\/\w+;base64,/, ''), 'base64'))
  return file
}

export function pruneImages(): void {
  const now = Date.now()
  try {
    for (const f of readdirSync(IMAGES_DIR)) {
      const p = join(IMAGES_DIR, f)
      if (now - statSync(p).mtimeMs > KEEP_MS) unlinkSync(p)
    }
  } catch {
    /* pasta vazia */
  }
}
