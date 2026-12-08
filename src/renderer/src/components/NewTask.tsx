import { useEffect, useRef, useState } from 'react'
import type { Account, AgentKind, Effort, Environment, Plan, TermSpec } from '../../../shared/types'
import { newId } from '../util'
import { Dot } from './TermPane'

type Mode = 'auto' | AgentKind

const MODELS = ['', 'haiku', 'sonnet', 'opus', 'fable']
const EFFORTS: ('' | Effort)[] = ['', 'low', 'medium', 'high', 'xhigh']
const kTok = (n?: number): string => (n === undefined ? '' : n >= 1000 ? `${Math.round(n / 1000)}k` : `${n}`)
const shortModel = (m?: string): string => (m ?? '').replace(/^claude-/, '').replace(/-\d{8}$/, '').replace(/\[.*\]$/, '')

/** Nova tarefa: o orquestrador escolhe agente, conta, modelo e esforço; você confirma ou ajusta. */
export function NewTask(props: {
  cwd: string
  projectId: string
  env: Environment | null
  account: Account
  onOpen: (spec: TermSpec) => void
  /** Manda a tarefa para um Claude já aberto (fila do cockpit). */
  onSend: (termId: string, text: string) => void
  onCancel: () => void
}) {
  const [text, setText] = useState('')
  const [mode, setMode] = useState<Mode>('auto')
  const [plan, setPlan] = useState<(Plan & { prompt: string }) | null>(null)
  const [busy, setBusy] = useState(false)
  /** Com um Claude parado que serve: enviar para ele (padrão) ou abrir um terminal novo. */
  const [reuse, setReuse] = useState(true)
  const ta = useRef<HTMLTextAreaElement>(null)

  useEffect(() => ta.current?.focus(), [])

  const title = (t: string, fallback: string): string => {
    const one = t.trim().split('\n')[0] ?? ''
    return one ? (one.length > 42 ? `${one.slice(0, 40)}…` : one) : fallback
  }

  const go = async (): Promise<void> => {
    if (busy) return
    if (plan) {
      if (plan.reuse && reuse) props.onSend(plan.reuse, plan.prompt)
      else open(plan)
      return
    }
    if (mode === 'auto') {
      setBusy(true)
      try {
        setReuse(true)
        setPlan(await window.sc.plan(text, props.cwd, props.projectId))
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
      why: p.reasons,
      // modelo forçado (!opus) ou ajustado à mão: o router do cockpit respeita
      pinned: !!p.model && p.reasons.some(r => r === 'ajustado à mão' || (r.startsWith('!') && MODELS.includes(r.slice(1))))
    })
  }

  // ajustar o plano vale para um terminal novo (o aberto já tem modelo e conta)
  const patch = (x: Partial<Plan>): void => {
    setReuse(false)
    setPlan(p => (p ? { ...p, ...x, reasons: [...p.reasons.filter(r => r !== 'ajustado à mão'), 'ajustado à mão'] } : p))
  }
  const loggedIn = (a: Account): boolean => !!props.env?.accounts.find(x => x.id === a)?.loggedIn
  const target = plan?.reuse ? plan.overview?.find(t => t.id === plan.reuse) : undefined
  const sending = !!target && reuse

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
          placeholder={'O que fazer? (vazio = terminal livre)\n!opus, !haiku, !opencode, !a, !b (id da conta) no início forçam a escolha'}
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
                    {(props.env?.accounts.map(x => x.id) ?? ['a', 'b']).map(a => (
                      <option key={a} value={a}>
                        {a} · {props.env?.accounts.find(x => x.id === a)?.email ?? `conta ${a}`}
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
            {target && (
              <div className="seg">
                <button className={reuse ? 'on' : ''} onClick={() => setReuse(true)} title="Mesmo projeto, parado, mesmo modelo e contexto abaixo de 120k: entra na fila do cockpit">
                  enviar para {target.title}
                </button>
                <button className={reuse ? '' : 'on'} onClick={() => setReuse(false)}>
                  novo terminal
                </button>
              </div>
            )}
            {!!plan.overview?.length && (
              <div className="overview">
                {plan.overview.map(t => (
                  <div key={t.id} className={`ov-row ${t.id === plan.reuse ? 'pick' : ''}`}>
                    <Dot s={t.status} />
                    <span className="ov-title">{t.title}</span>
                    <span>· {t.agent === 'claude' ? [t.account ? `conta ${t.account}` : '', shortModel(t.model), kTok(t.ctxTokens)].filter(Boolean).join(' · ') : t.agent}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
        <div className="modal-foot">
          <span className="muted">{busy ? 'o orquestrador está decidindo…' : sending ? 'Enter envia' : plan ? 'Enter abre' : mode === 'auto' ? 'Enter planeja' : 'Enter abre'}</span>
          <span className="grow" />
          <button onClick={props.onCancel}>cancelar</button>
          <button className="primary" disabled={busy} onClick={() => void go()}>
            {sending ? 'enviar' : plan || mode !== 'auto' ? 'abrir' : 'planejar'}
          </button>
        </div>
      </div>
    </div>
  )
}
