#!/usr/bin/env node
// Servidor MCP mínimo (stdio, JSON-RPC uma mensagem por linha, sem dependências).
// Ferramentas status_update / status_done: o agente conta o progresso de uma tarefa longa e o
// sClaude mostra uma faixa embaixo do terminal. Grava SC_HOME/status-<SCLAUDE_TERM_ID>.json.
// Fora do sClaude (sem SCLAUDE_TERM_ID) as ferramentas respondem sem fazer nada.
import { mkdirSync, renameSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'

const HOME = process.env.SCLAUDE_HOME || process.env.SUPER_CLAUDE_HOME || join(homedir(), '.sclaude')
const TERM = process.env.SCLAUDE_TERM_ID

const TOOLS = [
  {
    name: 'status_update',
    description:
      'Mostra o progresso de uma tarefa longa, de vários passos, na janela do sClaude (uma faixa embaixo deste terminal). ' +
      'Chame ao começar uma tarefa com vários passos e de novo a cada passo importante, com um texto curto na língua do ' +
      'usuário (ex.: "rodando os testes 3/5") e, quando der para estimar, pct de 0 a 100. ' +
      'Não use em perguntas rápidas ou tarefas de um passo só. Chame status_done quando a tarefa acabar.',
    inputSchema: {
      type: 'object',
      properties: {
        text: { type: 'string', description: 'O que está acontecendo agora, em poucas palavras.' },
        pct: { type: 'number', minimum: 0, maximum: 100, description: 'Quanto já foi feito, 0 a 100 (opcional).' }
      },
      required: ['text']
    }
  },
  {
    name: 'status_done',
    description: 'Marca como concluída a tarefa contada com status_update (a faixa fecha e o usuário recebe um cartão). Texto curto opcional com o resultado.',
    inputSchema: { type: 'object', properties: { text: { type: 'string', description: 'Resumo curto do resultado (opcional).' } } }
  }
]

function save(status) {
  mkdirSync(HOME, { recursive: true })
  const file = join(HOME, `status-${TERM}.json`)
  writeFileSync(`${file}.tmp`, JSON.stringify({ ...status, at: Date.now() }))
  renameSync(`${file}.tmp`, file)
}

function call(name, args = {}) {
  const text = typeof args.text === 'string' ? args.text.trim().slice(0, 200) : ''
  if (name === 'status_update' && !text) throw new Error('text é obrigatório')
  if (!TERM) return 'ok (fora do sClaude: nada para mostrar)'
  if (name === 'status_update') {
    const pct = typeof args.pct === 'number' && Number.isFinite(args.pct) ? Math.max(0, Math.min(100, args.pct)) : undefined
    save({ text, pct, done: false })
    return 'ok'
  }
  if (name === 'status_done') {
    save({ text, done: true })
    return 'ok'
  }
  throw new Error(`ferramenta desconhecida: ${name}`)
}

function reply(id, result, error) {
  process.stdout.write(`${JSON.stringify(error ? { jsonrpc: '2.0', id, error } : { jsonrpc: '2.0', id, result })}\n`)
}

function handle(msg) {
  const { id, method, params } = msg
  // notificação (sem id): não responde
  if (id === undefined || id === null) return
  if (method === 'initialize')
    return reply(id, {
      protocolVersion: params?.protocolVersion ?? '2025-06-18',
      capabilities: { tools: {} },
      serverInfo: { name: 'sclaude-status', version: '0.1.0' }
    })
  if (method === 'ping') return reply(id, {})
  if (method === 'tools/list') return reply(id, { tools: TOOLS })
  if (method === 'tools/call') {
    try {
      return reply(id, { content: [{ type: 'text', text: call(params?.name, params?.arguments) }] })
    } catch (err) {
      return reply(id, { content: [{ type: 'text', text: String(err?.message ?? err) }], isError: true })
    }
  }
  reply(id, undefined, { code: -32601, message: `método desconhecido: ${method}` })
}

createInterface({ input: process.stdin }).on('line', line => {
  if (!line.trim()) return
  let msg
  try {
    msg = JSON.parse(line)
  } catch {
    return reply(null, undefined, { code: -32700, message: 'JSON inválido' })
  }
  for (const m of Array.isArray(msg) ? msg : [msg]) handle(m)
})
