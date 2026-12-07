import { atom, read, update } from 'claude-code'
import type { ModelCompleteRequest, ModelCompleteResult, Register, RenderChildren } from 'claude-code'

import type { Agent, AdvisorState, Tree, Limit, Meter, Route, Turn } from '../types'

// ─── Estado ──────────────────────────────────────────────────────────────────
const PANE = 'cockpit'
const ANNOTATOR = 'https://claude.ai/artifact/TwGMnXNE1mSsp5GjdR2wT4'

const theme = atom({ plugin: 'cockpit', key: 'theme' } as const, 'midnight')
const routerOn = atom({ plugin: 'cockpit', key: 'routerOn' } as const, true)
const route = atom({ plugin: 'cockpit', key: 'route' } as const, null as Route | null)
const model = atom({ plugin: 'cockpit', key: 'model' } as const, '')
const effort = atom({ plugin: 'cockpit', key: 'effort' } as const, '')
const meter = atom({ plugin: 'cockpit', key: 'meter' } as const, { limits: [] } as Meter, { shape: 'meter-1' })
const agents = atom({ plugin: 'cockpit', key: 'agents' } as const, [] as Agent[], { shape: 'agents-1' })
const turn = atom({ plugin: 'cockpit', key: 'turn' } as const, { startUsd: 0, lastUsd: 0 } as Turn)
const advisor = atom({ plugin: 'cockpit', key: 'advisor' } as const, { calls: 0, last: '', fallbacks: 0, busy: false } as AdvisorState, { shape: 'advisor-1' })
const trees = atom({ plugin: 'cockpit', key: 'trees' } as const, [] as Tree[], { shape: 'trees-1' })
const account = atom({ plugin: 'cockpit', key: 'account' } as const, '')
const tick = atom({ plugin: 'cockpit', key: 'tick' } as const, 0)

// ─── Temas (edite / adicione à vontade) ───────────────────────────────────────
type Palette = { bg: string; accent: string; text: string; muted: string; faint: string; good: string; warn: string; bad: string }
const MIDNIGHT: Palette = { bg: '#0d1117', accent: '#58a6ff', text: '#d7dce2', muted: '#a0a8b3', faint: '#3b4252', good: '#7ee787', warn: '#e3b341', bad: '#ff7b72' }
const THEMES: Record<string, Palette> = {
  midnight: MIDNIGHT,
  coral:    { bg: '#1c1816', accent: '#e8836b', text: '#e6e1dc', muted: '#9a918a', faint: '#3d3633', good: '#a3d9a5', warn: '#f2c46d', bad: '#ef6f6c' },
  nord:     { bg: '#2e3440', accent: '#88c0d0', text: '#eceff4', muted: '#7b88a1', faint: '#3b4252', good: '#a3be8c', warn: '#ebcb8b', bad: '#bf616a' },
  rose:     { bg: '#191724', accent: '#c4a7e7', text: '#e0def4', muted: '#908caa', faint: '#26233a', good: '#9ccfd8', warn: '#f6c177', bad: '#eb6f92' },
  gruvbox:  { bg: '#282828', accent: '#fabd2f', text: '#ebdbb2', muted: '#a89984', faint: '#3c3836', good: '#b8bb26', warn: '#fe8019', bad: '#fb4934' },
  mono:     { bg: '#101010', accent: '#ffffff', text: '#d0d0d0', muted: '#808080', faint: '#3a3a3a', good: '#d0d0d0', warn: '#ffffff', bad: '#ffffff' },
}

// ─── Advisor: fable high; se falhar (cota/limite/sobrecarga), opus 5.5 high ──
const ADVISORS = [
  { id: 'claude-fable-5-2', label: 'fable' },
  { id: 'claude-opus-5-5', label: 'opus 5.5' },
] as const
const ADVISOR_SYSTEM =
  'Você é o advisor sênior de uma sessão do Claude Code. Dê conselho curto, direto e acionável em português: ' +
  'o que fazer, o que evitar, riscos e o próximo passo. Sem enrolação, no máximo 12 linhas.'

type Run = (argv: string[], init?: { cwd?: string }) => Promise<{ exitCode: number; stdout: string }>
// Lê as worktrees do super-claude (sc-*/.claude/worktrees) só com git local: nada de rede.
async function readTrees(run: Run, here: string): Promise<Tree[]> {
  const ls = await run(['git', 'worktree', 'list', '--porcelain'])
  if (ls.exitCode !== 0) return []
  const out: Tree[] = []
  const base = (await run(['git', 'symbolic-ref', '--short', 'refs/remotes/origin/HEAD'])).stdout.trim() || 'origin/main'
  for (const block of ls.stdout.split(/\n\n+/)) {
    const path = /^worktree (.+)$/m.exec(block)?.[1]?.replace(/\\/g, '/')
    const branch = /^branch refs\/heads\/(.+)$/m.exec(block)?.[1]
    if (!path || !branch || !(/\/\.claude\/worktrees\//.test(path) || /\/sc-[^/]*$/.test(path))) continue
    const lines = (await run(['git', '-C', path, 'status', '--porcelain', '--untracked-files=all'])).stdout.split('\n').filter(l => l.trim() !== '' && !l.startsWith('?? .claude/'))
    const changes = lines.length
    const first = lines[0]?.trim() ?? ''
    const dirty = changes > 0
    const merged = (await run(['git', 'merge-base', '--is-ancestor', branch, base])).exitCode === 0
    const moved = (await run(['git', 'reflog', 'show', `refs/heads/${branch}`])).stdout.trim().split('\n').length > 1
    const isHere = here.replace(/\\/g, '/').startsWith(path)
    out.push({ branch, dirty, changes, first, merged: merged && moved, isHere })
  }
  return out
}

type Complete = (req: ModelCompleteRequest) => Promise<ModelCompleteResult>
async function askAdvisor(complete: Complete, question: string, context: string) {
  const errors: string[] = []
  for (const a of ADVISORS) {
    const r = await complete({ model: a.id, effort: 'high', system: ADVISOR_SYSTEM, prompt: `${context}\n\nPergunta:\n${question}`, maxTokens: 1800, timeoutMs: 120_000 })
    if (r.isAnswered) return { text: r.text as string, by: a.label, fellBack: a !== ADVISORS[0], errors }
    errors.push(`${a.label}: ${r.reason === 'api-error' ? String(r.error) : r.reason}`)
  }
  return { text: '', by: '', fellBack: true, errors }
}

// ─── Router: classifica o prompt e escolhe modelo + esforço ─────────────────
const HEAVY = /\b(arquitetur|refator|refactor|debug|bug|investig|migra|implement|projet|planej|design|analis|anális|otimiz|segurança|security|por que|why|teste|test)\w*/i
const LIGHT = /^(ok|sim|não|nao|valeu|obrigad|liguei|pronto|feito|continua|segue|blz|beleza|show)\b/i

function classify(text: string): Route {
  const t = text.trim()
  const hasCode = /```|\bfunction\b|=>|\{|\}|\.(ts|tsx|js|py|go|rs|java|cs)\b/.test(t)
  if (t.length > 900 || (HEAVY.test(t) && (hasCode || t.length > 200)))
    return { tier: 'pesado', model: 'opus', effort: 'high', why: hasCode ? 'código + tarefa complexa' : 'pedido longo/complexo' }
  if (t.length < 80 && !hasCode && (LIGHT.test(t) || !HEAVY.test(t)))
    return { tier: 'leve', model: 'haiku', effort: 'low', why: 'mensagem curta' }
  return { tier: 'médio', model: 'sonnet', effort: 'medium', why: HEAVY.test(t) ? 'tarefa técnica' : 'padrão' }
}

// ─── Helpers de desenho ──────────────────────────────────────────────────────
const bar = (pct: number, w = 14) => {
  const n = Math.max(0, Math.min(w, Math.round((pct / 100) * w)))
  return ['▰'.repeat(n), '▱'.repeat(w - n)] as const
}
const usd = (n?: number) => (n === undefined ? '—' : n < 0.01 ? `$${n.toFixed(3)}` : `$${n.toFixed(2)}`)
const kTok = (n?: number) => (n === undefined ? '—' : n >= 1000 ? `${Math.round(n / 1000)}k` : `${n}`)
const dur = (ms: number) => {
  const m = Math.max(0, Math.round(ms / 60000))
  return m >= 1440 ? `${Math.floor(m / 1440)}d${Math.floor((m % 1440) / 60)}h` : m >= 60 ? `${Math.floor(m / 60)}h${String(m % 60).padStart(2, '0')}` : `${m}min`
}
const limitName = (k: string) => (k === 'five_hour' ? 'janela 5h' : k === 'seven_day' ? 'semana' : k === 'spend_limit' ? 'gasto' : k)
const shortModel = (m: string) => m.replace(/^claude-/, '').replace(/-\d{8}$/, '').replace(/\[.*\]$/, '')

function compactAdvice(pct: number | undefined, c: Palette) {
  if (pct === undefined) return { text: 'sem leitura ainda', color: c.muted }
  if (pct < 40) return { text: 'não precisa', color: c.good }
  if (pct < 65) return { text: 'ok · compacte ao trocar de assunto', color: c.muted }
  if (pct < 80) return { text: 'vale compactar agora', color: c.warn }
  return { text: 'compacte já (auto vem aí)', color: c.bad }
}

async function refreshTrees($: { process: { run: Run } } & Parameters<typeof update>[0], here: string) {
  try {
    const list = await readTrees(argv => $.process.run(argv, { cwd: here }), here)
    await update($, trees, () => list)
  } catch {
    /* sem git ou sem permissão: a seção só fica vazia */
  }
}

// Lê o uso agora e só atualiza o painel se algo mudou (evita redesenho à toa).
async function refreshMeter($: { session: { usage: () => Promise<Parameters<typeof toMeter>[0]> } } & Parameters<typeof update>[0]) {
  try {
    const next = toMeter(await $.session.usage())
    const cur = await read($, meter)
    if (JSON.stringify(cur) !== JSON.stringify(next)) await update($, meter, () => next)
    void maybeSwitch($ as never, next.limits)
  } catch {
    /* sem leitura agora: tenta no próximo ciclo */
  }
}

async function applyTheme($: Parameters<typeof refreshMeter>[0] & { store: { set: (k: string, v: string) => Promise<unknown> }; ui: { open: (a: { id: string; title: string; backgroundColor?: string }) => Promise<unknown> } }, name: string) {
  await update($, theme, () => name)
  await $.store.set('cockpit.theme', name)
  await $.ui.open({ id: PANE, title: 'cockpit', backgroundColor: (THEMES[name] ?? MIDNIGHT).bg })
}

// ── Conta: grava o uso desta conta e pede ao launcher para trocar quando o limite enche ──
const SWITCH_AT = 97
let switchAsked = false
async function maybeSwitch($: { env: { get: (n: string) => Promise<string | undefined> }; fs: { read: (p: string) => Promise<string>; write: (p: string, d: string) => Promise<unknown> }; session: { id: () => Promise<string>; root: () => Promise<string> }; ui: { toast: (t: string, o?: { timeoutMs?: number }) => void }; clock: { now: () => Promise<number> } }, limits: readonly Limit[]) {
  const home = await $.env.get('SUPER_CLAUDE_HOME').catch(() => undefined)
  const acct = await $.env.get('SUPER_CLAUDE_ACCOUNT').catch(() => undefined)
  if (!home || !acct || limits.length === 0) return
  const worst = limits.reduce((a, b) => (b.percentUsed > a.percentUsed ? b : a))
  const now = await $.clock.now()
  await $.fs.write(`${home}/limits-${acct}.json`, JSON.stringify({ percent: worst.percentUsed, resetsAt: worst.resetsAt ?? null, at: now })).catch(() => undefined)
  if ((await $.env.get('SUPER_CLAUDE_AUTO').catch(() => undefined)) !== '1' || switchAsked || worst.percentUsed < SWITCH_AT) return
  // a outra conta tem folga? (sem registro = nunca usada neste launcher: tenta)
  const other = acct === 'a' ? 'b' : 'a'
  try {
    const o = JSON.parse(await $.fs.read(`${home}/limits-${other}.json`)) as { percent: number; resetsAt: string | null }
    const stillFull = o.percent >= SWITCH_AT && (o.resetsAt === null || Date.parse(o.resetsAt) > now)
    if (stillFull) {
      switchAsked = true
      $.ui.toast(`Conta ${acct} e conta ${other} com limite cheio. Aguarde o reset (${worst.resetsAt ?? '?'}).`, { timeoutMs: 12000 })
      return
    }
  } catch {
    /* sem leitura da outra conta */
  }
  switchAsked = true
  const sid = await $.session.id()
  const cwd = await $.session.root()
  // dentro do sClaude cada terminal tem seu arquivo; no launcher, um só
  const term = await $.env.get('SCLAUDE_TERM_ID').catch(() => undefined)
  await $.fs.write(term ? `${home}/switch-${term}` : `${home}/switch`, `${sid}\n${cwd}\n`)
  $.ui.toast(`Limite da conta ${acct} em ${Math.round(worst.percentUsed)}%: trocando para a conta ${other} e continuando a conversa…`, { timeoutMs: 15000 })
}

let startDir = ''
export const register: Register = on => {
  // ─── Início: comando, painel e relógio ────────────────────────────────────
  on('session.start', async ($, e, next) => {
    startDir = e.cwd
    void $.env.get('SUPER_CLAUDE_ACCOUNT').then(v => update($, account, () => v ?? '')).catch(() => undefined)
    void refreshTrees($, startDir)
    const saved = await $.store.get('cockpit.theme')
    if (typeof saved === 'string' && THEMES[saved]) await update($, theme, () => saved)
    const savedRouter = await $.store.get('cockpit.router')
    if (typeof savedRouter === 'boolean') await update($, routerOn, () => savedRouter)

    void $.ui.open({ id: PANE, title: 'cockpit', backgroundColor: (THEMES[(await read($, theme))] ?? MIDNIGHT).bg })
    // cada registro isolado: uma falha não derruba os outros
    const attempts: Array<() => Promise<unknown>> = [
      () =>
        $.tool.register({
          name: 'advisor',
          title: 'Advisor',
          description:
            'Consulta o advisor sênior (fable high, com opus 5.5 high de reserva). Use antes de decisões de arquitetura, ' +
            'quando estiver travado, ou antes de dar o trabalho por concluído. Passe a pergunta e o contexto essencial.',
          inputSchema: { type: 'object', properties: { question: { type: 'string' }, context: { type: 'string' } }, required: ['question'] },
          isReadOnly: true,
        }),
      () => $.command.register({ name: 'conselho', description: 'Pede conselho ao advisor (fable high → opus 5.5 high): /conselho <pergunta>' }),
      () => $.command.register({ name: 'tema', description: 'Troca o tema do painel: /tema (próximo) · /tema <nome> · /tema lista' }),
      () => $.command.register({ name: 'anotada', description: 'Envia ao Claude o PNG anotado mais recente de Downloads: /anotada <o que quer saber>' }),
      () => $.command.register({ name: 'anotar', description: 'Abre o anotador de prints no navegador (cole com Ctrl+V, marque, copie e cole aqui)' }),
      () =>
        $.command.register({
          name: 'cockpit',
          description: 'Painel lateral · /cockpit tema <nome> · /cockpit router on|off · /cockpit temas · /tema · /anotar · /anotada · /conselho <pergunta>',
        }),
    ]
    const failed: string[] = []
    for (const run of attempts) {
      try {
        await run()
      } catch (err) {
        failed.push(String(err).slice(0, 60))
      }
    }
    if (failed.length > 0) $.ui.toast(`cockpit: ${failed.length} registro(s) falharam: ${failed[0]}`)
    await update($, model, () => '')
    void $.session.model().then(m => update($, model, () => m))
    void $.session.usage().then(u => update($, meter, () => toMeter(u)))

    // Ao vivo: relógio e uso a cada 3s; worktrees (git) a cada 12s.
    let beat = 0
    $.clock.every(3_000, () => {
      beat += 1
      void $.clock.now().then(now => update($, tick, () => now))
      void refreshMeter($)
      if (beat % 4 === 0) void refreshTrees($, startDir)
    })
    void $.clock.now().then(now => update($, tick, () => now))

    return next(e)
  })

  on('tool.call', { tool: 'mcp__cockpit__advisor' }, async ($, e) => {
    const input = e as unknown as { question?: string; context?: string }
    await update($, advisor, a => ({ ...a, busy: true }))
    const r = await askAdvisor(req => $.model.complete(req), input.question ?? '', input.context ?? '')
    await update($, advisor, a => ({ calls: a.calls + 1, last: r.by || 'falhou', fallbacks: a.fallbacks + (r.fellBack && r.by ? 1 : 0), busy: false }))
    if (!r.text) return { result: `Advisor indisponível agora (${r.errors.join(' | ')}). Siga com seu melhor julgamento.` }
    if (r.fellBack) $.ui.toast('fable indisponível — advisor respondeu com opus 5.5 high', { timeoutMs: 6000 })
    return { result: `[advisor: ${r.by}]\n${r.text}` }
  })

  on('command.run', { command: 'conselho' }, async ($, e) => {
    const q = e.args.trim()
    if (!q) return { text: 'Use: /conselho <pergunta>. O Claude também chama o advisor sozinho pela ferramenta advisor.' }
    await update($, advisor, a => ({ ...a, busy: true }))
    const r = await askAdvisor(req => $.model.complete(req), q, '')
    await update($, advisor, a => ({ calls: a.calls + 1, last: r.by || 'falhou', fallbacks: a.fallbacks + (r.fellBack && r.by ? 1 : 0), busy: false }))
    if (!r.text) return { text: `Advisor indisponível (${r.errors.join(' | ')})` }
    return { text: `[advisor: ${r.by}${r.fellBack ? ' · reserva' : ''}]\n${r.text}` }
  })

  on('command.run', { command: 'anotar' }, async $ => {
    const { platform } = await $.session.info()
    // página local do repositório (sem conta, sem internet); o artifact fica só de reserva
    const dir = (await $.env.get('COCKPIT_DIR').catch(() => undefined)) ?? ''
    const local = dir !== '' ? `${dir.replace(/[\\/]+$/, '')}/annotator/index.html` : ''
    const target = local !== '' ? (platform === 'windows' ? local : `file://${local}`) : ANNOTATOR
    const argv =
      platform === 'macos' ? ['open', target] : platform === 'windows' ? ['cmd', '/c', 'start', '', target] : ['xdg-open', target]
    try {
      const r = await $.process.run(argv)
      if (r.exitCode === 0) return { text: 'Anotador aberto. Cole o print com Ctrl+V, marque, clique em "copiar imagem" e cole aqui com Ctrl+V.' }
    } catch {
      /* cai no link abaixo */
    }
    return { text: `Não consegui abrir o navegador. Abra: ${target}` }
  })

  on('command.run', { command: 'anotada' }, async ($, e) => {
    const home = ((await $.env.get('HOME').catch(() => undefined)) ?? (await $.env.get('USERPROFILE').catch(() => undefined)) ?? '').replace(/[\\/]+$/, '')
    if (home === '') return { text: 'Não achei a sua pasta pessoal para procurar em Downloads.' }
    const dir = `${home}/Downloads`
    const files = (await $.fs.list(dir).catch(() => [])).filter(f => f.kind === 'file' && /^anotado.*\.png$/i.test(f.name))
    const newest = files.sort((a, b) => b.mtimeMs - a.mtimeMs)[0]
    if (!newest) return { text: `Nenhum "anotado-*.png" em ${dir}. No anotador, clique em "salvar PNG" e tente de novo.` }
    const ask = e.args.trim() || 'Descreva o que está marcado e o que as marcações pedem.'
    void $.prompt.submit({ text: `Leia a imagem anotada em ${dir}/${newest.name} (as setas, caixas e textos são instruções minhas). ${ask}` })
    return { text: `Enviando ${newest.name} ao Claude…` }
  })

  on('command.run', { command: 'tema' }, async ($, e) => {
    const names = Object.keys(THEMES)
    const arg = e.args.trim()
    const cur = await read($, theme)
    if (arg === 'lista') return { text: `Temas: ${names.map(n => (n === cur ? `[${n}]` : n)).join(' · ')}` }
    const pick = arg === '' ? names[(names.indexOf(cur) + 1) % names.length] : arg
    if (!pick || !THEMES[pick]) return { text: `Tema "${arg}" não existe. Temas: ${names.join(' · ')}` }
    await applyTheme($ as never, pick)
    return { text: `Tema: ${pick}  (/tema para o próximo · /tema lista)` }
  })

  on('command.run', { command: 'cockpit' }, async ($, e) => {
    const [cmd, arg] = e.args.trim().split(/\s+/)
    if (cmd === 'tema' && arg) {
      if (!THEMES[arg]) return { text: `Tema "${arg}" não existe. Temas: ${Object.keys(THEMES).join(', ')}` }
      await applyTheme($, arg)
      return { text: `Tema: ${arg}` }
    }
    if (cmd === 'anotar') return { text: `Anotador de prints (cole, marque, copie e cole de volta aqui): ${ANNOTATOR}` }
    if (cmd === 'temas') return { text: `Temas: ${Object.keys(THEMES).join(', ')}` }
    if (cmd === 'router' && (arg === 'on' || arg === 'off')) {
      await update($, routerOn, () => arg === 'on')
      await $.store.set('cockpit.router', arg === 'on')
      if (arg === 'off') $.ui.status(undefined)
      return { text: `Router ${arg === 'on' ? 'ligado' : 'desligado'}` }
    }
    await $.ui.open({ id: PANE, title: 'cockpit' })
    return { text: 'Painel aberto.' }
  })

  // ─── Router ───────────────────────────────────────────────────────────────
  on('prompt.submit', async ($, e, next) => {
    if (!e.command && !e.isMeta && (await read($, routerOn))) {
      let r = classify(e.text)
      const prev = await read($, route)
      const ctxTok = (await read($, meter)).ctxTokens ?? 0
      const switching = prev !== null && prev.model !== r.model
      // Trocar de modelo joga fora o cache do prompt: o contexto inteiro vai de novo, sem desconto.
      if (switching && ctxTok > 60_000 && r.tier !== 'pesado') {
        $.ui.toast(
          `Tarefa ${r.tier} → ficaria em ${r.model}·${r.effort}, mas a troca reenviaria ${kTok(ctxTok)} tokens sem cache. ` +
            `Mantive ${prev.model}·${r.effort}; numa conversa nova sairia mais barato.`,
          { key: 'cockpit-route', timeoutMs: 9000 },
        )
        r = { ...r, model: prev.model, why: 'mantido p/ não perder cache' }
      } else if (switching && ctxTok > 30_000) {
        $.ui.toast(
          `Tarefa ${r.tier} → ${r.model}·${r.effort}. A troca reenvia ${kTok(ctxTok)} tokens de contexto sem cache; ` +
            `se for virar assunto novo, /clear sai mais barato.`,
          { key: 'cockpit-route', timeoutMs: 9000 },
        )
      }
      await update($, route, () => r)
      $.ui.status(`rota ${r.model}·${r.effort} (${r.tier})`)
    }
    return next(e)
  })

  on('turn.start', async ($, e, next) => {
    if (e.agentId === undefined) {
      const m = await read($, meter)
      await update($, turn, t => ({ ...t, startUsd: m.usd ?? 0 }))
    }
    return next(e)
  })

  on('turn.step', async function* ($, e, next) {
    void refreshMeter($)
    if (e.agentId !== undefined) return yield* next(e)
    const r = (await read($, routerOn)) ? await read($, route) : null
    const sent = r ? { ...e, model: r.model, effort: r.effort } : e
    await update($, model, () => sent.model)
    await update($, effort, () => (sent.effort === undefined ? 'padrão' : String(sent.effort)))
    return yield* next(sent)
  })

  // ─── Medidas: contexto, custo, limites ────────────────────────────────────
  on('session.measure', async ($, e, next) => {
    const m = toMeter(e)
    await update($, meter, () => m)
    await update($, turn, t => ({ ...t, lastUsd: Math.max(0, (m.usd ?? 0) - t.startUsd) }))
    return next(e)
  })

  // ─── Subagentes ───────────────────────────────────────────────────────────
  on('agent.spawn', async ($, e, next) => {
    const res = await next(e)
    if ('agentId' in res && res.agentId) {
      const now = await $.clock.now()
      const a: Agent = { id: res.agentId, type: e.subagentType, desc: e.description, model: res.model, status: 'rodando', startedAt: now }
      await update($, agents, list => [...list, a].slice(-30))
    }
    return res
  })

  on('agent.report', async ($, e, next) => {
    const now = await $.clock.now()
    const status = e.status === 'completed' ? 'ok' : e.status === 'failed' ? 'falhou' : 'parado'
    await update($, agents, list => list.map(a => (a.id === e.agentId ? { ...a, status, endedAt: now } : a)))
    return next(e)
  })

  // ─── O painel ─────────────────────────────────────────────────────────────
  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text, Button } = $.ui.resolve(e)
    const themeName = await read($, theme)
    const c: Palette = THEMES[themeName] ?? MIDNIGHT
    const m = await read($, meter)
    const r = await read($, route)
    const rOn = await read($, routerOn)
    const t = await read($, turn)
    const list = await read($, agents)
    const adv = await read($, advisor)
    const acct = await read($, account)
    const wts = await read($, trees)
    const now = (await read($, tick)) || Date.now()
    const mdl = shortModel((await read($, model)) || '—')
    const eff = (await read($, effort)) || 'padrão (até o 1º turno)'
    const w = Math.max(8, Math.min(18, (e.props.bodyColumns ?? 30) - 14))

    const Section = (p: { title: string; children?: RenderChildren }) => (
      <Box flexDirection="column" marginBottom={1}>
        <Text color={c.muted} bold>{p.title.toUpperCase()}</Text>
        {p.children}
      </Box>
    )
    const Row = (p: { k: string; v: string; color?: string }) => (
      <Box justifyContent="space-between">
        <Text color={c.muted}>{p.k}</Text>
        <Text color={p.color ?? c.text}>{p.v}</Text>
      </Box>
    )
    const Meter = (p: { pct: number; color: string }) => {
      const [fill, rest] = bar(p.pct, w)
      return (
        <Text>
          <Text color={p.color}>{fill}</Text>
          <Text color={c.faint}>{rest}</Text>
          <Text color={c.muted}> {Math.round(p.pct)}%</Text>
        </Text>
      )
    }

    const ctx = m.ctxPct
    const ctxColor = ctx === undefined ? c.muted : ctx >= 80 ? c.bad : ctx >= 65 ? c.warn : c.accent
    const advice = compactAdvice(ctx, c)
    const running = list.filter(a => a.status === 'rodando')
    const done = list.filter(a => a.status !== 'rodando').slice(-4).reverse()

    return (
      <Box flexDirection="column" paddingX={1}>
        <Section title="modelo">
          {acct !== '' && <Row k="conta" v={acct} color={c.accent} />}
          <Row k="modelo" v={mdl} color={c.accent} />
          <Row k="esforço" v={eff} />
          <Row k="router" v={rOn ? (r ? `${r.tier} · ${r.why}` : 'aguardando') : 'desligado'} color={rOn ? c.text : c.muted} />
        </Section>

        <Section title="contexto">
          {ctx === undefined ? <Text color={c.muted}>sem leitura ainda</Text> : <Meter pct={ctx} color={ctxColor} />}
          <Row k="tokens" v={`${kTok(m.ctxTokens)} / ${kTok(m.window)}`} />
          <Row k="compactar?" v={advice.text} color={advice.color} />
          {ctx !== undefined && ctx >= 65 && (
            <Button label="compactar agora" onPress={() => void $.session.compact()} />
          )}
        </Section>

        <Section title="limites">
          {m.limits.length === 0 && <Text color={c.muted}>sem leitura (só em assinatura)</Text>}
          {m.limits.map(l => {
            const left = Math.max(0, 100 - l.percentUsed)
            const reset = l.resetsAt ? Date.parse(l.resetsAt) - now : undefined
            const col = left < 15 ? c.bad : left < 35 ? c.warn : c.good
            return (
              <Box flexDirection="column">
                <Row k={limitName(l.kind)} v={`restam ${Math.round(left)}%`} color={col} />
                <Meter pct={l.percentUsed} color={col} />
                {reset !== undefined && <Text color={c.muted}>reset em {dur(reset)}</Text>}
              </Box>
            )
          })}
          {m.limits.some(l => l.percentUsed >= 95) && (
            <Text color={c.warn}>limite quase no fim: saia e rode `super-claude --trocar`</Text>
          )}
        </Section>

        <Section title="advisor">
          <Row k="principal" v="fable · high" color={c.accent} />
          <Row k="reserva" v="opus 5.5 · high" />
          <Row k="consultas" v={`${adv.calls}${adv.fallbacks ? ` · ${adv.fallbacks} na reserva` : ''}`} />
          <Row k="última" v={adv.busy ? 'pensando…' : adv.last || '—'} color={adv.busy ? c.warn : c.text} />
        </Section>

        <Section title={`worktrees · ${wts.length}`}>
          {wts.length === 0 && <Text color={c.muted}>nenhuma do super-claude</Text>}
          {wts.map(w => (
            <Box justifyContent="space-between">
              <Text color={w.isHere ? c.accent : c.text}>{w.isHere ? '● ' : ''}{w.branch.replace(/^worktree-/, '').replace(/^sc-/, '')}</Text>
              <Text color={w.merged && !w.dirty ? c.good : w.dirty ? c.warn : c.muted}>
                {w.dirty ? (w.first.length > 28 ? `${w.first.slice(0, 27)}…` : w.first) : w.merged ? 'mergeada' : 'em andamento'}
              </Text>
            </Box>
          ))}
        </Section>

        <Section title="tema">
          <Box flexWrap="wrap">
            {Object.keys(THEMES).map(n => (
              <Button key={n} plain onPress={() => void applyTheme($, n)}>
                <Text color={n === themeName ? c.accent : c.muted} bold={n === themeName}>{n === themeName ? `[${n}]` : n} </Text>
              </Button>
            ))}
          </Box>
        </Section>

        <Section title={`subagentes · ${running.length} ativos`}>
          {list.length === 0 && <Text color={c.muted}>nenhum ainda</Text>}
          {running.map(a => (
            <Text>
              <Text color={c.accent}>● </Text>
              <Text color={c.text}>{a.type}</Text>
              <Text color={c.muted}> {a.desc} · {dur(now - a.startedAt)}</Text>
            </Text>
          ))}
          {done.map(a => (
            <Text>
              <Text color={a.status === 'ok' ? c.good : c.bad}>{a.status === 'ok' ? '✓ ' : '✗ '}</Text>
              <Text color={c.muted}>{a.type} {a.desc}{a.endedAt ? ` · ${dur(a.endedAt - a.startedAt)}` : ''}</Text>
            </Text>
          ))}
        </Section>
      </Box>
    )
  })
}

function toMeter(u: { context: { percent?: number; tokens?: number; window: number }; rateLimits: readonly Limit[]; cost?: { usd: number } }): Meter {
  return {
    ctxPct: u.context.percent,
    ctxTokens: u.context.tokens,
    window: u.context.window,
    usd: u.cost?.usd,
    limits: u.rateLimits.map(l => ({ kind: l.kind, percentUsed: l.percentUsed, resetsAt: l.resetsAt })),
  }
}
