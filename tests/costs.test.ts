import assert from 'node:assert/strict'
import { test } from 'node:test'
import { costRows, forgetCost, trackCost } from '../src/main/costs'

const total = (): number => costRows().reduce((a, r) => a + r.usd, 0)

test('a primeira leitura só fixa o ponto de partida', () => {
  trackCost('t1', 5, 'P', 'a')
  assert.equal(total(), 0)
})

test('soma só o que cresceu entre leituras', () => {
  trackCost('t1', 5.5, 'P', 'a')
  trackCost('t1', 6, 'P', 'a')
  assert.ok(Math.abs(total() - 1) < 1e-9)
})

test('total menor que o anterior = conversa nova: conta tudo', () => {
  trackCost('t1', 0.25, 'P', 'a')
  assert.ok(Math.abs(total() - 1.25) < 1e-9)
})

test('leitura inválida é ignorada e terminal fechado recomeça do zero', () => {
  trackCost('t1', undefined, 'P', 'a')
  trackCost('t1', Number.NaN, 'P', 'a')
  assert.ok(Math.abs(total() - 1.25) < 1e-9)
  forgetCost('t1')
  trackCost('t1', 9, 'P', 'a')
  assert.ok(Math.abs(total() - 1.25) < 1e-9)
})

test('separa por projeto e conta', () => {
  trackCost('t2', 1, 'Q', 'b')
  trackCost('t2', 2, 'Q', 'b')
  const q = costRows().find(r => r.project === 'Q' && r.account === 'b')
  assert.ok(q && Math.abs(q.usd - 1) < 1e-9)
})
