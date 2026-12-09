import { useEffect, useMemo, useState } from 'react'
import type { AppState, CostRow } from '../../../shared/types'
import { accountLabel } from '../util'

const usd = (n: number): string => (n < 0.01 ? (n > 0 ? '<$0.01' : '$0') : `$${n.toFixed(2)}`)

const dayKey = (t: number): string => {
  const d = new Date(t)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

function sum(rows: CostRow[], from: string): number {
  return rows.filter(r => r.day >= from).reduce((a, r) => a + r.usd, 0)
}

function group(rows: CostRow[], by: (r: CostRow) => string): [string, number][] {
  const m = new Map<string, number>()
  for (const r of rows) m.set(by(r), (m.get(by(r)) ?? 0) + r.usd)
  return [...m].sort((a, b) => b[1] - a[1])
}

/** Quanto o Claude gastou (medido pelo cockpit), por dia, projeto e conta; e o teto por conversa. */
export function CostsModal(props: { state: AppState; update: (fn: (s: AppState) => AppState) => void; onClose: () => void }) {
  const [rows, setRows] = useState<CostRow[] | null>(null)
  const budget = props.state.prefs?.budgetUsd ?? 0
  const [draft, setDraft] = useState(budget ? String(budget) : '')

  useEffect(() => {
    const load = (): void => void window.sc.costs().then(setRows)
    load()
    const t = setInterval(load, 5000)
    return () => clearInterval(t)
  }, [])

  const view = useMemo(() => {
    const all = rows ?? []
    const now = Date.now()
    const today = dayKey(now)
    const d7 = dayKey(now - 6 * 86_400_000)
    const d30 = dayKey(now - 29 * 86_400_000)
    const days = Array.from({ length: 14 }, (_, i) => dayKey(now - (13 - i) * 86_400_000))
    const byDay = new Map(group(all, r => r.day))
    const max = Math.max(0.01, ...days.map(d => byDay.get(d) ?? 0))
    const last30 = all.filter(r => r.day >= d30)
    return {
      today: sum(all, today),
      week: sum(all, d7),
      month: sum(all, d30),
      days: days.map(d => ({ d, v: byDay.get(d) ?? 0, h: ((byDay.get(d) ?? 0) / max) * 100 })),
      projects: group(last30, r => r.project).slice(0, 8),
      accounts: group(last30, r => r.account)
    }
  }, [rows])

  const commit = (): void => {
    const n = Number(draft.replace(',', '.'))
    if (draft.trim() === '' || n === 0) props.update(s => ({ ...s, prefs: { ...s.prefs, budgetUsd: undefined } }))
    else if (n > 0) props.update(s => ({ ...s, prefs: { ...s.prefs, budgetUsd: Math.round(n * 100) / 100 } }))
    else setDraft(budget ? String(budget) : '')
  }

  return (
    <div className="overlay" onPointerDown={e => e.target === e.currentTarget && props.onClose()}>
      <div className="modal costs" onKeyDown={e => e.key === 'Escape' && props.onClose()}>
        <div className="modal-head">
          <b>Custos do Claude</b>
          <span className="muted">medido pelo cockpit, desde que o app passou a registrar</span>
        </div>
        <div className="cost-tiles">
          <div><span className="muted">hoje</span><b>{usd(view.today)}</b></div>
          <div><span className="muted">7 dias</span><b>{usd(view.week)}</b></div>
          <div><span className="muted">30 dias</span><b>{usd(view.month)}</b></div>
        </div>
        <div className="cost-days" title="últimos 14 dias">
          {view.days.map(x => (
            <span key={x.d} className="cost-day" title={`${x.d}: ${usd(x.v)}`}>
              <i style={{ height: `${Math.max(x.v > 0 ? 4 : 0, x.h)}%` }} />
            </span>
          ))}
        </div>
        <div className="cost-cols">
          <div>
            <div className="muted">por projeto (30 dias)</div>
            {view.projects.length === 0 && <div className="muted">nada registrado ainda</div>}
            {view.projects.map(([p, v]) => (
              <div key={p} className="cost-row"><span>{p}</span><b>{usd(v)}</b></div>
            ))}
          </div>
          <div>
            <div className="muted">por conta (30 dias)</div>
            {view.accounts.map(([a, v]) => (
              <div key={a} className="cost-row"><span>{accountLabel(a)}</span><b>{usd(v)}</b></div>
            ))}
          </div>
        </div>
        <label className="cost-budget" title="Aviso aos 80% e ao passar do teto, no cartão de atividade">
          <span>Teto por conversa (US$)</span>
          <input
            value={draft}
            placeholder="sem teto"
            inputMode="decimal"
            onChange={e => setDraft(e.target.value)}
            onBlur={commit}
            onKeyDown={e => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
          />
        </label>
        <div className="modal-foot">
          <button onClick={props.onClose}>Fechar</button>
        </div>
      </div>
    </div>
  )
}
