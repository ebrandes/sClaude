import { useEffect, useState } from 'react'
import type { Dispatch, ReactNode, SetStateAction } from 'react'
import type { CockpitCtl, CockpitState, NetState, Scheduled, TermSpec } from '../../../shared/types'
import { accountLabel } from '../util'

// limite suave da compactação automática; abaixo de 100k não compensa (sistema + ferramentas + resumo)
const SOFT = [150_000, 200_000, 300_000, 500_000]
const SOFT_DEFAULT = 150_000

const kTok = (n?: number): string => (n === undefined ? '—' : n >= 1000 ? `${Math.round(n / 1000)}k` : `${n}`)
const usd = (n?: number): string => (n === undefined ? '—' : `$${n < 0.01 ? n.toFixed(3) : n.toFixed(2)}`)
const limitName = (k: string): string => (k === 'five_hour' ? 'janela 5h' : k === 'seven_day' ? 'semana' : k === 'spend_limit' ? 'gasto' : k)
const shortModel = (m: string): string => m.replace(/^claude-/, '').replace(/-\d{8}$/, '').replace(/\[.*\]$/, '') || '—'
const ctxColor = (p?: number): string => (p === undefined ? 'var(--muted)' : p >= 80 ? 'var(--bad)' : p >= 65 ? 'var(--warn)' : 'var(--accent2)')
const TRIGGER: Record<string, string> = { manual: '/compact', auto: 'auto do Claude', plugin: 'plugin', precompute: 'pré-cálculo do Claude', cockpit: 'auto do cockpit', pedido: 'pedido seu' }

function ago(ms: number): string {
  const s = Math.round((Date.now() - ms) / 1000)
  return s < 60 ? `${s}s` : s < 3600 ? `${Math.round(s / 60)}min` : `${Math.floor(s / 3600)}h${String(Math.round((s % 3600) / 60)).padStart(2, '0')}`
}
const mmss = (ms: number): string => {
  const s = Math.max(0, Math.round(ms / 1000))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}
/** 2d 5h · 3h 10min · 12min */
function dur(ms: number): string {
  const m = Math.max(0, Math.round(ms / 60000))
  return m >= 1440 ? `${Math.floor(m / 1440)}d ${Math.floor((m % 1440) / 60)}h` : m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}min` : `${m}min`
}
const hhmm = (t: number): string => new Date(t).toTimeString().slice(0, 5)
/** Valor do datetime-local (hora local, sem segundos). */
const localInput = (t: number): string => {
  const d = new Date(t - new Date(t).getTimezoneOffset() * 60_000)
  return d.toISOString().slice(0, 16)
}
/** "hoje 14:30" · "amanhã 09:00" · "12/12 09:00" */
function when(t: number): string {
  const d = new Date(t)
  const day = new Date(d).setHours(0, 0, 0, 0)
  const today = new Date().setHours(0, 0, 0, 0)
  const name = day === today ? 'hoje' : day - today === 86_400_000 ? 'amanhã' : `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}`
  return `${name} ${hhmm(t)}`
}
const tomorrow9 = (): number => {
  const d = new Date()
  d.setDate(d.getDate() + 1)
  return d.setHours(9, 0, 0, 0)
}

/** Conexão como o main vê (o ponto da barra de título). */
function useOnline(): boolean {
  const [net, setNet] = useState<NetState | null>(null)
  useEffect(() => {
    void window.sc.net().then(s => s && setNet(s))
    return window.sc.onNet(setNet)
  }, [])
  return net?.online !== false
}

function Bar({ pct, color }: { pct: number; color: string }) {
  return (
    <span className="bar wide">
      <i style={{ width: `${Math.max(0, Math.min(100, pct))}%`, background: color }} />
    </span>
  )
}

/** Lê o estado que o plugin grava a cada 3 s para este terminal. */
function useCockpit(id: string | undefined): [CockpitState | null, Dispatch<SetStateAction<CockpitState | null>>] {
  const [st, setSt] = useState<CockpitState | null>(null)
  useEffect(() => {
    setSt(null)
    if (!id) return
    let alive = true
    const read = (): void => void window.sc.cockpit(id).then(s => alive && setSt(s))
    read()
    const iv = setInterval(read, 2000)
    return () => {
      alive = false
      clearInterval(iv)
    }
  }, [id])
  return [st, setSt]
}

/** Botão da barra de título: contexto na etiqueta; abre e fecha o painel lateral. */
export function CockpitButton({ spec, open, onToggle }: { spec: TermSpec | undefined; open: boolean; onToggle: () => void }) {
  const id = spec?.agent === 'claude' ? spec.id : undefined
  const [st] = useCockpit(id)
  if (!id) return null
  const live = st !== null && Date.now() - st.at < 15_000
  const pct = st?.meter.ctxPct
  return (
    <button className={`ico ${open ? 'on' : ''}`} title="Painel do cockpit deste terminal: modelo, contexto, cache, limites, compactação" onClick={onToggle}>
      <span style={{ color: live ? ctxColor(pct) : 'var(--muted)' }}>◈</span> cockpit{live && pct !== undefined ? ` ${Math.round(pct)}%` : ''}
    </button>
  )
}

function Sec({ title, right, children }: { title: string; right?: ReactNode; children?: ReactNode }) {
  return (
    <div className="cp-sec">
      <div className="cp-head">
        <span>{title}</span>
        {right}
      </div>
      {children}
    </div>
  )
}

function Kv({ k, children, color }: { k: string; children: ReactNode; color?: string }) {
  return (
    <div className="kv">
      <span>{k}</span>
      <span className="cp-v" style={color ? { color } : undefined}>
        {children}
      </span>
    </div>
  )
}

/**
 * Painel lateral (direita) do cockpit do terminal ativo, como o painel do plugin dentro do Claude:
 * modelo, contexto e compactação, cache, limites, advisor, worktrees, subagentes e a fila.
 * Fala com o plugin por arquivo (main/cockpit.ts).
 */
export function CockpitPanel({ spec, onClose, scheduled, onSchedule, onUnschedule }: { spec: TermSpec; onClose: () => void; scheduled: Scheduled[]; onSchedule: (text: string, at: number) => void; onUnschedule: (id: string) => void }) {
  const [st, setSt] = useCockpit(spec.id)
  const online = useOnline()
  const [sent, setSent] = useState('')
  const [draft, setDraft] = useState('')
  const [now, setNow] = useState(Date.now())
  useEffect(() => {
    const iv = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(iv)
  }, [])

  const live = st !== null && now - st.at < 15_000
  // agendar: junto da fila; a lista aparece mesmo sem sinal do cockpit (para cancelar)
  const sched = (
    <Schedule
      live={live}
      online={online}
      now={now}
      items={scheduled}
      draft={live ? draft : ''}
      onSchedule={(at: number) => {
        onSchedule(draft.trim(), at)
        setDraft('')
        setSent(`agendada para ${when(at)}`)
      }}
      onCancel={onUnschedule}
    />
  )
  const send = (patch: CockpitCtl, note: string): void => {
    setSent(note)
    void window.sc.cockpitSend(spec.id, patch)
    // o plugin lê a cada 3 s; a nota some quando o estado novo chega
    setTimeout(() => setSent(s => (s === note ? '' : s)), 7000)
    setSt(s => (s ? { ...s, ...('routerOn' in patch ? { routerOn: !!patch.routerOn } : {}), ...('autoCompactAt' in patch ? { autoCompactAt: patch.autoCompactAt ?? 0 } : {}), ...(patch.submit ? { queued: [...(s.queued ?? []), ...patch.submit] } : {}) } : s))
  }

  return (
    <aside className="cockpit-panel">
      <div className="cp-top">
        <span>
          <span style={{ color: 'var(--accent2)' }}>◈</span> cockpit
        </span>
        <span className="muted cp-line">{spec.title}</span>
        <span className="grow" />
        <button className="mini" title="Fechar o painel" onClick={onClose}>
          ×
        </button>
      </div>
      {!live ? (
        <>
          <div className="pop-empty">
            <b>sem sinal do cockpit</b>
            <span className="muted">
              {st ? `último sinal há ${ago(st.at)}: o Claude deste terminal parou?` : 'o plugin grava o estado a cada 3 s depois que o Claude abre. Se continuar assim, o plugin não carregou: veja /plugin no terminal.'}
            </span>
          </div>
          {scheduled.length > 0 && <div className="cp-sec">{sched}</div>}
        </>
      ) : (
        <Body st={st} now={now} send={send} draft={draft} setDraft={setDraft} spec={spec} sched={sched} />
      )}
      <div className="pop-foot muted">{sent || (st ? `atualizado há ${ago(st.at)}` : '')}</div>
    </aside>
  )
}

function Body(p: { st: CockpitState; now: number; send: (patch: CockpitCtl, note: string) => void; draft: string; setDraft: (s: string) => void; spec: TermSpec; sched: ReactNode }) {
  const { st, now, send, draft, setDraft } = p
  const pct = st.meter.ctxPct
  const c = st.cache
  const left = c?.warmUntil !== undefined ? c.warmUntil - now : undefined
  const warm = c?.warm !== undefined && left !== undefined && left > 0 && c.warm
  const lt = c?.lastTurn
  const ltTotal = lt ? lt.read + lt.write + lt.input : 0
  const r = st.route
  const lastC = st.compactions?.filter(x => x.trigger !== 'precompute').slice(-1)[0]
  const agents = st.agents ?? []
  const running = agents.filter(a => a.status === 'rodando')
  const done = agents.filter(a => a.status !== 'rodando').slice(-5).reverse()
  const adv = st.advisor
  const trees = st.trees ?? []
  const soft = st.autoCompactAt

  return (
    <div className="cp-body">
      <Sec title="modelo" right={<span style={{ color: st.busy ? 'var(--warn)' : 'var(--good)' }}>{st.busy ? 'trabalhando' : 'pronto'}</span>}>
        <Kv k="conta">{accountLabel(st.account || p.spec.account)}</Kv>
        <Kv k="modelo" color="var(--accent2)">
          {shortModel(st.model)}
        </Kv>
        <Kv k="esforço">{st.effort || 'padrão (até o 1º turno)'}</Kv>
        <Kv k="custo">
          {usd(st.meter.usd)} <span className="muted">· turno {usd(st.lastUsd)}</span>
        </Kv>
        <div className="kv">
          <span>router</span>
          <button className={`toggle ${st.routerOn ? 'on' : ''}`} onClick={() => send({ routerOn: !st.routerOn }, st.routerOn ? 'desligando o router…' : 'ligando o router…')}>
            {st.routerOn ? 'ligado' : 'desligado'}
          </button>
        </div>
        <span className="muted">
          {!st.routerOn
            ? 'cada mensagem usa o modelo do terminal'
            : r
              ? `${r.tier} → ${shortModel(r.hold?.model ?? r.model)}·${r.hold ? (r.hold.effort ?? 'padrão') : r.effort} · ${r.why}`
              : 'escolhe modelo e esforço a cada mensagem; aguardando a primeira'}
        </span>
      </Sec>

      <Sec title="contexto" right={<span style={{ color: ctxColor(pct) }}>{pct === undefined ? '—' : `${Math.round(pct)}%`}</span>}>
        <Bar pct={pct ?? 0} color={ctxColor(pct)} />
        <Kv k="tokens">
          {kTok(st.meter.ctxTokens)} / {kTok(st.meter.window)}
        </Kv>
        <Kv k="compactou">{lastC ? `há ${ago(lastC.at)} · ${TRIGGER[lastC.trigger] ?? lastC.trigger}` : st.lastCompactAt ? `há ${ago(st.lastCompactAt)}` : 'ainda não'}</Kv>
        {st.engineAutoAt !== undefined && <Kv k="auto do Claude">em {kTok(st.engineAutoAt)}</Kv>}
        <span className="cp-plan">{st.compactPending ? `compacta ao fim deste turno (${st.compactPending})` : st.compactPlan ?? '—'}</span>
        {st.coldHint && <span className="cp-hint">{st.coldHint}</span>}
        <div className="pop-row">
          <button
            className={`toggle ${soft ? 'on' : ''}`}
            title="Compactação automática do cockpit: só entre turnos e com o cache quente"
            onClick={() => send({ autoCompactAt: soft ? 0 : SOFT_DEFAULT }, soft ? 'desligando o auto…' : 'ligando o auto…')}
          >
            auto {soft ? 'ligado' : 'desligado'}
          </button>
          {soft > 0 && (
            <select value={soft} title="Limite suave: abaixo disso nunca compacta sozinho" onChange={e => send({ autoCompactAt: Number(e.target.value) }, 'salvando…')}>
              {(SOFT.includes(soft) ? SOFT : [...SOFT, soft].sort((a, b) => a - b)).map(n => (
                <option key={n} value={n}>
                  depois de {kTok(n)}
                </option>
              ))}
            </select>
          )}
          <span className="grow" />
          <button onClick={() => send({ compact: true }, st.busy ? 'compacta quando o turno acabar…' : 'compactando…')}>compactar agora</button>
        </div>
        {(st.compactions?.length ?? 0) > 0 && (
          <div className="cp-list">
            {[...(st.compactions ?? [])].reverse().map(x => (
              <span key={`${x.at}${x.trigger}`} className="muted cp-line">
                {hhmm(x.at)} · {TRIGGER[x.trigger] ?? x.trigger}
                {x.before !== undefined ? ` · ${kTok(x.before)}` : ''}
                {x.after !== undefined ? ` → ${kTok(x.after)}` : ''}
              </span>
            ))}
          </div>
        )}
      </Sec>

      <Sec
        title="cache"
        right={
          c?.warm === undefined ? <span>sem leitura</span> : warm ? <span style={{ color: 'var(--good)' }}>quente · {mmss(left ?? 0)}</span> : <span style={{ color: 'var(--muted)' }}>frio</span>
        }
      >
        {c?.ttlMs !== undefined && (
          <Kv k="validade">
            {c.ttlMs >= 3_600_000 ? '1h' : '5min'}
            {c.lastRequestAt ? <span className="muted"> · último pedido há {ago(c.lastRequestAt)}</span> : null}
          </Kv>
        )}
        {lt && ltTotal > 0 ? (
          <>
            <Kv k="último turno" color={lt.read / ltTotal >= 0.8 ? 'var(--good)' : 'var(--warn)'}>
              {Math.round((lt.read / ltTotal) * 100)}% do cache
            </Kv>
            <Kv k="lidos · gravados">
              {kTok(lt.read)} · {kTok(lt.write)} <span className="muted">· novos {kTok(lt.input)}</span>
            </Kv>
          </>
        ) : (
          <span className="muted">sem turno ainda neste Claude</span>
        )}
        {c?.sessionHitPct !== undefined && <Kv k="sessão">{c.sessionHitPct}% lido do cache</Kv>}
        {!warm && c?.recacheTokens !== undefined && <Kv k="próxima relê">{kTok(c.recacheTokens)} a preço cheio</Kv>}
        {c?.missCauses?.length ? <span className="muted">última falha: {c.missCauses.join(', ').replace(/_/g, ' ')}</span> : null}
      </Sec>

      <Sec title="limites">
        {st.meter.limits.length === 0 && <span className="muted">sem leitura (só em assinatura)</span>}
        {st.meter.limits.map(l => {
          const leftPct = Math.max(0, 100 - l.percentUsed)
          const col = leftPct < 15 ? 'var(--bad)' : leftPct < 35 ? 'var(--warn)' : 'var(--good)'
          const reset = l.resetsAt ? Date.parse(l.resetsAt) - now : undefined
          return (
            <div key={l.kind} className="cp-limit">
              <Kv k={limitName(l.kind)} color={col}>
                restam {Math.round(leftPct)}%
              </Kv>
              <Bar pct={l.percentUsed} color={col} />
              {reset !== undefined && <span className="muted">reset em {dur(reset)}</span>}
            </div>
          )
        })}
      </Sec>

      <Sec title="advisor">
        <Kv k="principal" color="var(--accent2)">
          fable · high
        </Kv>
        <Kv k="reserva">opus 5.5 · high</Kv>
        {adv && (
          <>
            <Kv k="consultas">
              {adv.calls}
              {adv.fallbacks ? ` · ${adv.fallbacks} na reserva` : ''}
            </Kv>
            <Kv k="última" color={adv.busy ? 'var(--warn)' : undefined}>
              {adv.busy ? 'pensando…' : adv.last || '—'}
            </Kv>
          </>
        )}
      </Sec>

      <Sec title={`worktrees · ${trees.length}`}>
        {trees.length === 0 && <span className="muted">nenhuma do super-claude</span>}
        {trees.map(w => (
          <div key={w.branch} className="kv">
            <span style={{ color: w.isHere ? 'var(--accent2)' : 'var(--text)' }}>
              {w.isHere ? '● ' : ''}
              {w.branch.replace(/^worktree-/, '').replace(/^sc-/, '')}
            </span>
            <span className="cp-v" style={{ color: w.merged && !w.dirty ? 'var(--good)' : w.dirty ? 'var(--warn)' : 'var(--muted)' }}>
              {w.dirty ? `${w.changes} alteraç${w.changes === 1 ? 'ão' : 'ões'}` : w.merged ? 'mergeada' : 'em andamento'}
            </span>
          </div>
        ))}
      </Sec>

      <Sec title={`subagentes · ${running.length} ativos`}>
        {agents.length === 0 && <span className="muted">nenhum ainda</span>}
        {running.map(a => (
          <span key={a.id} className="cp-line">
            <span style={{ color: 'var(--accent2)' }}>● </span>
            {a.type} <span className="muted">{a.desc} · {dur(now - a.startedAt)}</span>
          </span>
        ))}
        {done.map(a => (
          <span key={a.id} className="cp-line muted">
            <span style={{ color: a.status === 'ok' ? 'var(--good)' : 'var(--bad)' }}>{a.status === 'ok' ? '✓ ' : '✗ '}</span>
            {a.type} {a.desc}
            {a.endedAt ? ` · ${dur(a.endedAt - a.startedAt)}` : ''}
          </span>
        ))}
      </Sec>

      <Sec
        title="fila"
        right={
          (st.queued?.length ?? 0) > 0 ? (
            <button className="toggle" onClick={() => send({ clearQueue: true }, 'limpando a fila…')}>
              limpar ({st.queued!.length})
            </button>
          ) : undefined
        }
      >
        {st.queued?.map((q, i) => (
          <span key={i} className="queued">
            {i + 1}. {q.length > 90 ? `${q.slice(0, 88)}…` : q}
          </span>
        ))}
        <textarea
          rows={2}
          placeholder={st.busy ? 'próxima mensagem: vai quando este turno acabar (Ctrl+Enter)' : 'mensagem para a fila (Ctrl+Enter)'}
          value={draft}
          onChange={e => setDraft(e.target.value)}
          onKeyDown={e => {
            if (e.key === 'Enter' && e.ctrlKey && draft.trim()) {
              e.preventDefault()
              send({ submit: [draft.trim()] }, st.busy ? 'na fila: vai quando o turno acabar' : 'enviando…')
              setDraft('')
            }
          }}
        />
        {p.sched}
      </Sec>
    </div>
  )
}

/**
 * Agendar o texto da fila para uma hora (o main manda na hora certa, com conexão e o terminal
 * aberto) e a lista das agendadas deste terminal, com ✕ para cancelar.
 */
function Schedule(p: { live: boolean; online: boolean; now: number; items: Scheduled[]; draft: string; onSchedule: (at: number) => void; onCancel: (id: string) => void }) {
  const [custom, setCustom] = useState('')
  const [err, setErr] = useState('')
  const can = !!p.draft.trim()
  const go = (at: number): void => {
    if (!can) return setErr('escreva a mensagem acima primeiro')
    if (!(at > Date.now())) return setErr('escolha uma hora no futuro')
    setErr('')
    setCustom('')
    p.onSchedule(at)
  }
  const items = [...p.items].sort((a, b) => a.at - b.at)
  return (
    <div className="cp-sched">
      {p.live && (
        <div className="pop-row">
          <span className="muted">agendar</span>
          <button disabled={!can} title="Mandar o texto acima daqui a 15 minutos" onClick={() => go(Date.now() + 15 * 60_000)}>
            15 min
          </button>
          <button disabled={!can} title="Mandar o texto acima daqui a 1 hora" onClick={() => go(Date.now() + 60 * 60_000)}>
            1 h
          </button>
          <button disabled={!can} title="Mandar o texto acima amanhã às 9h" onClick={() => go(tomorrow9())}>
            amanhã 9h
          </button>
        </div>
      )}
      {p.live && (
        <div className="pop-row">
          <input type="datetime-local" value={custom} min={localInput(p.now)} onChange={e => setCustom(e.target.value)} />
          <button disabled={!can || !custom} onClick={() => go(new Date(custom).getTime())}>
            agendar
          </button>
        </div>
      )}
      {err && <span className="cp-hint">{err}</span>}
      {items.map(m => {
        const due = m.at <= p.now
        const wait = !due ? '' : !p.online ? 'aguardando conexão' : !p.live ? 'aguardando terminal' : 'enviando…'
        return (
          <div key={m.id} className="kv sched-item">
            <span className="cp-line" title={m.text}>
              <span style={{ color: due ? 'var(--warn)' : 'var(--accent2)' }}>{when(m.at)}</span> {m.text}
            </span>
            <span className="cp-v">
              {wait && <span className="muted">{wait} </span>}
              <button className="mini" title="Cancelar" onClick={() => p.onCancel(m.id)}>
                ✕
              </button>
            </span>
          </div>
        )
      })}
    </div>
  )
}
