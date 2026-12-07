import { useEffect, useRef, useState } from 'react'
import type { Account, AgentKind, Effort, Environment, Plan, TermSpec } from '../../../shared/types'
import { newId } from '../util'

type Mode = 'auto' | AgentKind

const MODELS = ['', 'haiku', 'sonnet', 'opus', 'fable']
const EFFORTS: ('' | Effort)[] = ['', 'low', 'medium', 'high', 'xhigh']

/** Nova tarefa: o orquestrador escolhe agente, conta, modelo e esforço; você confirma ou ajusta. */
export function NewTask(props: { cwd: string; env: Environment | null; account: Account; onOpen: (spec: TermSpec) => void; onCancel: () => void }) {
  const [text, setText] = useState('')
  const [mode, setMode] = useState<Mode>('auto')
  const [plan, setPlan] = useState<(Plan & { prompt: string }) | null>(null)
  const [busy, setBusy] = useState(false)
  const ta = useRef<HTMLTextAreaElement>(null)

  useEffect(() => ta.current?.focus(), [])

  const title = (t: string, fallback: string): string => {
    const one = t.trim().split('\n')[0] ?? ''
    return one ? (one.length > 42 ? `${one.slice(0, 40)}…` : one) : fallback
  }

  const go = async (): Promise<void> => {
    if (busy) return
    if (plan) {
      open(plan)
      return
    }
    if (mode === 'auto') {
      setBusy(true)
      try {
        setPlan(await window.sc.plan(text, props.cwd))
      } finally {
        setBusy(false)
      }
      return
    }
    open({ tier: 'padrao', agent: mode, account: mode === 'claude' ? props.account : undefined, reasons: ['escolha manual'], prompt: text.trim() })
  }

  const open = (p: Plan & { prompt: string }): void => {
    props.onOpen({
      id: newId(),
      title: title(p.prompt, p.agent),
      agent: p.agent,
      account: p.account,
      model: p.model || undefined,
      effort: p.effort || undefined,
      prompt: p.prompt || undefined,
      sessionId: p.agent === 'claude' ? crypto.randomUUID() : undefined,
      why: p.reasons
    })
  }

  const patch = (x: Partial<Plan>): void => setPlan(p => (p ? { ...p, ...x, reasons: [...p.reasons.filter(r => r !== 'ajustado à mão'), 'ajustado à mão'] } : p))
  const loggedIn = (a: Account): boolean => !!props.env?.accounts.find(x => x.id === a)?.loggedIn

  return (
    <div className="overlay" onPointerDown={e => e.target === e.currentTarget && props.onCancel()}>
      <div className="modal newtask" onKeyDown={e => e.key === 'Escape' && props.onCancel()}>
        <div className="modal-head">
          <b>Nova tarefa</b>
          <span className="muted">{props.cwd}</span>
        </div>
        <textarea
          ref={ta}
          rows={4}
          placeholder={'O que fazer? (vazio = terminal livre)\n!opus, !haiku, !opencode, !a, !b no início forçam a escolha'}
          value={text}
          onChange={e => {
            setText(e.target.value)
            setPlan(null)
          }}
          onKeyDown={e => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault()
              void go()
            }
          }}
        />
        <div className="seg">
          {(['auto', 'claude', 'opencode', 'shell'] as Mode[]).map(m => (
            <button
              key={m}
              className={m === mode ? 'on' : ''}
              onClick={() => {
                setMode(m)
                setPlan(null)
              }}
            >
              {m === 'auto' ? 'orquestrador' : m}
            </button>
          ))}
        </div>
        {plan && (
          <div className="plan">
            <div className="plan-row">
              <span className={`tier tier-${plan.tier}`}>{plan.tier}</span>
              <select value={plan.agent} onChange={e => patch({ agent: e.target.value as AgentKind })}>
                <option value="claude">claude</option>
                <option value="opencode">opencode</option>
              </select>
              {plan.agent === 'claude' && (
                <>
                  <select value={plan.account} onChange={e => patch({ account: e.target.value as Account })}>
                    {(['a', 'b'] as Account[]).map(a => (
                      <option key={a} value={a}>
                        {props.env?.accounts.find(x => x.id === a)?.email ?? `conta ${a}`}
                        {loggedIn(a) ? '' : ' (sem login)'}
                      </option>
                    ))}
                  </select>
                  <select value={plan.model ?? ''} onChange={e => patch({ model: e.target.value || undefined })}>
                    {MODELS.map(m => (
                      <option key={m} value={m}>
                        {m || 'modelo padrão'}
                      </option>
                    ))}
                  </select>
                  <select value={plan.effort ?? ''} onChange={e => patch({ effort: (e.target.value || undefined) as Effort | undefined })}>
                    {EFFORTS.map(m => (
                      <option key={m} value={m}>
                        {m || 'esforço padrão'}
                      </option>
                    ))}
                  </select>
                </>
              )}
            </div>
            <ul className="reasons">
              {plan.reasons.map(r => (
                <li key={r}>{r}</li>
              ))}
            </ul>
          </div>
        )}
        <div className="modal-foot">
          <span className="muted">{busy ? 'o orquestrador está decidindo…' : plan ? 'Enter abre' : mode === 'auto' ? 'Enter planeja' : 'Enter abre'}</span>
          <span className="grow" />
          <button onClick={props.onCancel}>cancelar</button>
          <button className="primary" disabled={busy} onClick={() => void go()}>
            {plan || mode !== 'auto' ? 'abrir' : 'planejar'}
          </button>
        </div>
      </div>
    </div>
  )
}
