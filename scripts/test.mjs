// Testes do processo principal: empacota cada tests/*.test.ts com esbuild (electron trocado por um
// stub) e roda com o test runner do Node. Uso: npm test
import { build } from 'esbuild'
import { spawnSync } from 'node:child_process'
import { mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const root = resolve(import.meta.dirname, '..')
const out = join(tmpdir(), `sclaude-tests-${process.pid}`)
mkdirSync(out, { recursive: true })
const stub = join(out, 'electron-stub.cjs')
writeFileSync(stub, "module.exports = { app: { isPackaged: false, getAppPath: () => '.' } }\n")

const files = readdirSync(join(root, 'tests')).filter(f => f.endsWith('.test.ts'))
const built = []
for (const f of files) {
  const outfile = join(out, f.replace(/\.ts$/, '.cjs'))
  await build({
    entryPoints: [join(root, 'tests', f)],
    bundle: true,
    platform: 'node',
    format: 'cjs',
    outfile,
    alias: { electron: stub },
    logLevel: 'error'
  })
  built.push(outfile)
}

const r = spawnSync(process.execPath, ['--test', ...built], { stdio: 'inherit', env: { ...process.env, SCLAUDE_HOME: join(out, 'home') } })
rmSync(out, { recursive: true, force: true })
process.exit(r.status ?? 1)
