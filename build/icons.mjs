// Gera os ícones a partir de build/icon.svg (precisa do ImageMagick 7 no PATH): `node build/icons.mjs`
// build/icon.png (1024) e build/icon.ico são do instalador (o .icns do mac o electron-builder tira do png);
// resources/icons/* vão junto com o app: janela (Linux/dev) e bandeja (16 px e @2x, um por estado do ditado).
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const root = join(import.meta.dirname, '..')
const svg = readFileSync(join(root, 'build', 'icon.svg'), 'utf8')
const out = join(root, 'resources', 'icons')
mkdirSync(out, { recursive: true })
const magick = (...args) => execFileSync('magick', args, { stdio: 'inherit' })
const png = (src, size, file, ...extra) => magick('-background', 'none', src, '-resize', `${size}x${size}`, ...extra, file)

png(join(root, 'build', 'icon.svg'), 1024, join(root, 'build', 'icon.png'))
magick('-background', 'none', join(root, 'build', 'icon.svg'), '-define', 'icon:auto-resize=256,128,64,48,32,24,16', join(root, 'build', 'icon.ico'))
png(join(root, 'build', 'icon.svg'), 256, join(out, 'icon.png'))

// bandeja: desligado = cinza apagado; ligado = colorido; gravando = bolinha vermelha; transcrevendo = âmbar
const badge = color => svg.replace('</svg>', `<circle cx="792" cy="792" r="232" fill="${color}" stroke="#0a0a0b" stroke-width="64"/></svg>`)
const states = { off: [svg, '-colorspace', 'Gray', '-channel', 'A', '-evaluate', 'multiply', '0.6', '+channel'], on: [svg], rec: [badge('#e63c3c')], busy: [badge('#e6aa28')] }
const tmp = join(tmpdir(), `sclaude-icon-${process.pid}.svg`)
for (const [name, [src, ...extra]] of Object.entries(states)) {
  writeFileSync(tmp, src)
  png(tmp, 16, join(out, `tray-${name}.png`), ...extra)
  png(tmp, 32, join(out, `tray-${name}@2x.png`), ...extra)
}
rmSync(tmp)
