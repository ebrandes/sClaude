import assert from 'node:assert/strict'
import { copyFileSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { run } from '../src/main/exec'

// Regressão: no Windows o git fica em "C:\Program Files\Git\..." e, passando por shell, o caminho
// quebrava no espaço (as skills nunca baixavam). Executável em pasta com espaço tem que rodar.
test('run executa um .exe em pasta com espaço', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'sc exec '))
  try {
    const sub = join(dir, 'Program Files')
    mkdirSync(sub)
    const exe = join(sub, process.platform === 'win32' ? 'node.exe' : 'node')
    copyFileSync(process.execPath, exe)
    const r = await run(exe, ['-e', 'console.log("ok " + process.argv.length)', 'a b'])
    assert.equal(r.code, 0, r.stderr)
    assert.match(r.stdout, /^ok /)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('run devolve código diferente de zero sem lançar', async () => {
  const r = await run(process.execPath, ['-e', 'process.exit(3)'])
  assert.equal(r.code, 3)
})
