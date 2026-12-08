import { useState } from 'react'
import type { Account, AccountInfo, AppState, Environment } from '../../../shared/types'
import { accountList, switchAt, weekPct } from '../util'

const barColor = (pct: number, at: number): string => (pct >= at ? 'var(--bad)' : pct >= at - 10 ? 'var(--warn)' : 'var(--accent2)')

function resetIn(iso: string | null | undefined): string {
  if (!iso) return ''
  const m = Math.round((Date.parse(iso) - Date.now()) / 60000)
  if (m <= 0) return ''
  return m < 60 * 24 ? `volta em ${Math.floor(m / 60)}h${String(m % 60).padStart(2, '0')}` : `volta em ${Math.floor(m / 1440)}d ${Math.floor((m % 1440) / 60)}h`
}

/** Outra conta listada com o mesmo login (mesmo e-mail): dividem o mesmo limite. */
export function sameLogin(env: Environment | null, id: Account): Account | undefined {
  const mail = env?.accounts.find(a => a.id === id)?.email
  return mail ? env?.accounts.find(a => a.id !== id && a.email === mail)?.id : undefined
}

/**
 * Contas: e-mail, login e uso da semana de cada uma; adicionar (pasta nova + terminal para o /login),
 * tirar da lista (a pasta fica), apelido e o limite em que o cockpit troca de conta.
 */
export function AccountsModal(props: {
  state: AppState
  env: Environment | null
  update: (fn: (s: AppState) => AppState) => void
  /** Abre um terminal do Claude na pasta da conta para o /login; false se não há pasta aberta. */
  onLogin: (id: Account) => boolean
  onRefresh: () => void
  onClose: () => void
}) {
  const { state, env, update } = props
  const list = accountList(state)
  const at = switchAt(state)
  const [removing, setRemoving] = useState<Account | null>(null)
  const [msg, setMsg] = useState('')
  const [busy, setBusy] = useState(false)
  /** Rascunho do limite: vale ao sair do campo ou com Enter (digitar "8" no caminho de "85" não grava). */
  const [atDraft, setAtDraft] = useState(String(at))
  const commitAt = (): void => {
    const n = Math.round(Number(atDraft))
    if (n >= 50 && n <= 100) update(s => ({ ...s, prefs: { ...s.prefs, autoSwitchAt: n } }))
    else setAtDraft(String(at))
  }
  const info = (id: Account): AccountInfo | undefined => env?.accounts.find(a => a.id === id)

  const setList = (fn: (l: { id: Account; label?: string }[]) => { id: Account; label?: string }[]): void =>
    update(s => {
      const accounts = fn(accountList(s))
      return { ...s, accounts, account: accounts.some(a => a.id === s.account) ? s.account : (accounts[0]?.id ?? 'a') }
    })

  const add = async (): Promise<void> => {
    if (!state.activeProject) {
      setMsg('Abra uma pasta primeiro: o login roda num terminal do projeto.')
      return
    }
    setBusy(true)
    try {
      const { id } = await window.sc.addAccount()
      setList(l => [...l, { id }])
      props.onLogin(id)
      props.onRefresh()
      props.onClose()
    } catch (e) {
      setMsg(`Não consegui criar a conta: ${String(e)}`)
    } finally {
      setBusy(false)
    }
  }

  const login = (id: Account): void => {
    if (props.onLogin(id)) props.onClose()
    else setMsg('Abra uma pasta primeiro: o login roda num terminal do projeto.')
  }

  return (
    <div className="overlay" onPointerDown={e => e.target === e.currentTarget && props.onClose()}>
      <div className="modal accounts" onKeyDown={e => e.key === 'Escape' && props.onClose()}>
        <div className="modal-head">
          <b>Contas do Claude</b>
          <span className="muted">cada conta é uma pasta de login (CLAUDE_CONFIG_DIR)</span>
        </div>
        {list.map(({ id, label }) => {
          const a = info(id)
          const pct = weekPct(a?.limit)
          const dup = sameLogin(env, id)
          return (
            <div key={id} className={`acc-row ${state.account === id ? 'on' : ''}`} data-acc={id}>
              <div className="acc-line">
                <span className="acct-id">{id}</span>
                <input
                  className="acc-label"
                  placeholder="apelido"
                  value={label ?? ''}
                  onChange={e => {
                    const v = e.target.value
                    setList(l => l.map(x => (x.id === id ? { ...x, label: v || undefined } : x)))
                  }}
                />
                <span className="acc-mail">{!a ? 'lendo…' : a.loggedIn ? (a.email ?? 'logada') : 'sem login'}</span>
                <span className="grow" />
                {a?.loggedIn && (
                  <span className="acc-pct" title={`uso da semana${a.limit ? ` · ${resetIn(a.limit.weeklyResetsAt ?? a.limit.resetsAt)}` : ''}`}>
                    <span className="bar">
                      <i style={{ width: `${pct}%`, background: barColor(pct, at) }} />
                    </span>
                    {a.limit ? `${pct}%` : '--'}
                  </span>
                )}
                {state.account === id ? (
                  <span className="muted">preferida</span>
                ) : (
                  <button className="link" onClick={() => update(s => ({ ...s, account: id }))}>
                    preferir
                  </button>
                )}
                {a && !a.loggedIn && (
                  <button className="link" onClick={() => login(id)}>
                    entrar
                  </button>
                )}
                <button className="mini x" title="Tirar da lista" disabled={list.length <= 1} onClick={() => setRemoving(id)}>
                  remover
                </button>
              </div>
              <div className="acc-dir muted">{a?.dir ?? ''}</div>
              {dup && (
                <div className="acc-warn">
                  mesmo login da conta {dup} ({a?.email}): as duas dividem o mesmo limite, trocar entre elas não adianta.{' '}
                  <button className="link" onClick={() => login(id)}>
                    entrar com outro usuário
                  </button>{' '}
                  <span className="muted">(no terminal: /login e escolha a outra conta)</span>
                </div>
              )}
              {removing === id && (
                <div className="acc-warn">
                  Tirar a conta {id} da lista? A pasta {a?.dir ?? ''} fica no disco, com o login; nada é apagado.{' '}
                  <button
                    className="link"
                    onClick={() => {
                      setRemoving(null)
                      setList(l => l.filter(x => x.id !== id))
                      props.onRefresh()
                    }}
                  >
                    tirar da lista
                  </button>{' '}
                  <button className="link" onClick={() => setRemoving(null)}>
                    cancelar
                  </button>
                </div>
              )}
            </div>
          )
        })}
        <label className="acc-at">
          trocar de conta ao passar de
          <input
            type="number"
            min={50}
            max={100}
            value={atDraft}
            onChange={e => setAtDraft(e.target.value)}
            onBlur={commitAt}
            onKeyDown={e => e.key === 'Enter' && commitAt()}
          />
          % da semana <span className="muted">(o orquestrador evita a conta; terminal aberto troca e reabrir vai para uma com folga)</span>
        </label>
        {msg && <div className="acc-warn">{msg}</div>}
        <div className="modal-foot">
          <span className="muted">Adicionar cria uma pasta nova e abre um terminal: rode /login lá (o sClaude não toca em senha).</span>
          <span className="grow" />
          <button onClick={props.onClose}>fechar</button>
          <button className="primary" disabled={busy} onClick={() => void add()}>
            + adicionar conta
          </button>
        </div>
      </div>
    </div>
  )
}

/** Rodapé: conta preferida para terminais novos do Claude, com o uso da semana de cada uma. */
export function AccountPick(props: { state: AppState; env: Environment | null; onPick: (id: Account) => void; onManage: () => void }) {
  const at = switchAt(props.state)
  return (
    <span className="acc-pick">
      <select value={props.state.account} title="Conta para terminais novos do Claude" onChange={e => props.onPick(e.target.value)}>
        {accountList(props.state).map(({ id, label }) => {
          const a = props.env?.accounts.find(x => x.id === id)
          const pct = weekPct(a?.limit)
          return (
            <option key={id} value={id}>
              {[id, label || a?.email?.split('@')[0], a ? (a.loggedIn ? (a.limit ? `${pct}%${pct >= at ? ' cheia' : ''}` : '--') : 'sem login') : ''].filter(Boolean).join(' · ')}
            </option>
          )
        })}
      </select>
      <button className="mini" title="Contas" onClick={props.onManage}>
        contas
      </button>
    </span>
  )
}
