import { useEffect, useRef, useState } from 'react'
import type { Account, AccountInfo, AppState, Environment, TermSpec } from '../../../shared/types'
import { disposeTerm } from '../termhost'
import { accountList, switchAt, weekPct } from '../util'
import { TermPane } from './TermPane'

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
  /** Abre o modal de login da conta (terminal próprio, não precisa de pasta aberta). */
  onLogin: (id: Account) => void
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
    props.onLogin(id)
    props.onClose()
  }
  const [outing, setOuting] = useState<Account | null>(null)
  const logout = async (id: Account): Promise<void> => {
    setOuting(id)
    setMsg('')
    const r = await window.sc.logout(id)
    setOuting(null)
    if (!r.ok) setMsg(`Não consegui desconectar a conta ${id}: ${r.error ?? 'erro'}`)
    props.onRefresh()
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
                {a?.loggedIn && (
                  <button className="link" disabled={outing === id} onClick={() => void logout(id)}>
                    {outing === id ? 'desconectando…' : 'desconectar'}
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
                  </button>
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
        {(env?.unlisted ?? []).map(u => (
          <div key={u.id} className="acc-row" data-acc={u.id}>
            <div className="acc-line">
              <span className="acct-id">{u.id}</span>
              <span className="acc-mail muted">{u.email ?? 'logada'} · fora da lista</span>
              <span className="grow" />
              <button
                className="link"
                onClick={() => {
                  setList(l => [...l, { id: u.id }])
                  props.onRefresh()
                }}
              >
                voltar para a lista
              </button>
            </div>
          </div>
        ))}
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
          % da semana <span className="muted">(Claude novo evita a conta; terminal aberto troca e reabrir vai para uma com folga)</span>
        </label>
        {msg && <div className="acc-warn">{msg}</div>}
        <div className="modal-foot">
          <span className="muted">Adicionar cria uma pasta nova e abre o login do Claude no navegador (o sClaude não toca em senha).</span>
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

/**
 * Login num terminal próprio, fora de qualquer pasta: `claude auth login` na pasta da conta (ou o
 * login do OpenCode). O Claude abre o navegador; ao sair com sucesso o modal fecha e as contas recarregam.
 */
export function LoginModal(props: { what: Account | 'opencode'; env: Environment | null; onDone: () => void; onClose: () => void }) {
  const { what } = props
  // um terminal por abertura do modal
  const [spec] = useState<TermSpec>(() =>
    what === 'opencode'
      ? { id: `login-${crypto.randomUUID()}`, title: 'login opencode', agent: 'shell', prompt: 'opencode auth login' }
      : { id: `login-${crypto.randomUUID()}`, title: `login conta ${what}`, agent: 'claude', account: what, login: true }
  )
  const [exit, setExit] = useState<number | null>(null)
  const close = (): void => {
    disposeTerm(spec.id)
    props.onDone()
    props.onClose()
  }
  useEffect(
    () =>
      window.sc.onTerm(e => {
        if (e.id !== spec.id || e.exitCode === undefined) return
        setExit(e.exitCode)
        // deu certo: fecha sozinho (o login do OpenCode fica num shell, que só sai com "exit")
        if (e.exitCode === 0) setTimeout(close, 1200)
      }),
    [spec.id]
  )
  useEffect(() => () => disposeTerm(spec.id), [spec.id])
  const mail = what === 'opencode' ? undefined : props.env?.accounts.find(a => a.id === what)?.email

  return (
    <div className="overlay">
      <div className="modal login">
        <div className="modal-head">
          <b>{what === 'opencode' ? 'Entrar no OpenCode' : `Entrar na conta ${what}`}</b>
          {mail && <span className="muted">hoje: {mail}</span>}
          <span className="grow" />
          <button onClick={close}>fechar</button>
        </div>
        {what !== 'opencode' && (
          <div className="muted login-tip">
            O navegador entra com o usuário do claude.ai que estiver aberto nele. Para outra conta, saia do claude.ai no navegador antes, ou copie o link
            abaixo para uma janela anônima.
          </div>
        )}
        <div className="login-term">
          <TermPane
            spec={spec}
            cwd=""
            restore={false}
            status={undefined}
            active
            visible
            bare
            maximized={false}
            onFocus={() => undefined}
            onClose={close}
            onToggleMax={() => undefined}
            onImage={() => undefined}
          />
        </div>
        {exit !== null && <div className={exit === 0 ? 'muted' : 'acc-warn'}>{exit === 0 ? 'Login feito.' : `O login saiu com código ${exit}. Enter no terminal tenta de novo.`}</div>}
      </div>
    </div>
  )
}

/** Menu do clique direito numa conta (barra lateral). */
export function AccountMenu(props: {
  id: Account
  x: number
  y: number
  state: AppState
  env: Environment | null
  update: (fn: (s: AppState) => AppState) => void
  onLogin: (id: Account) => void
  onRefresh: () => void
  onClose: () => void
}) {
  const { id, state } = props
  const a = props.env?.accounts.find(x => x.id === id)
  const list = accountList(state)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const box = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const down = (e: PointerEvent): void => {
      if (!box.current?.contains(e.target as Node)) props.onClose()
    }
    const key = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') props.onClose()
    }
    window.addEventListener('pointerdown', down, true)
    window.addEventListener('keydown', key, true)
    return () => {
      window.removeEventListener('pointerdown', down, true)
      window.removeEventListener('keydown', key, true)
    }
  }, [])

  const logout = async (): Promise<void> => {
    setBusy(true)
    setErr('')
    const r = await window.sc.logout(id)
    setBusy(false)
    props.onRefresh()
    if (r.ok) props.onClose()
    else setErr(`Não consegui desconectar: ${r.error ?? 'erro'}`)
  }
  const login = (): void => {
    props.onLogin(id)
    props.onClose()
  }
  const remove = (): void => {
    props.update(s => {
      const accounts = accountList(s).filter(x => x.id !== id)
      return { ...s, accounts, account: accounts.some(x => x.id === s.account) ? s.account : (accounts[0]?.id ?? 'a') }
    })
    props.onRefresh()
    props.onClose()
  }

  // não deixa o menu sair da janela
  const left = Math.min(props.x, window.innerWidth - 230)
  const top = Math.min(props.y, window.innerHeight - 190)
  return (
    <div ref={box} className="ctx-menu" style={{ left, top }} onContextMenu={e => e.preventDefault()}>
      <div className="ctx-head muted">
        conta {id}
        {a?.email ? ` · ${a.email}` : a && !a.loggedIn ? ' · sem login' : ''}
      </div>
      {a?.loggedIn ? (
        <>
          <button onClick={login}>entrar com outro usuário</button>
          <button disabled={busy} onClick={() => void logout()}>
            {busy ? 'desconectando…' : 'desconectar'}
          </button>
        </>
      ) : (
        <button onClick={login}>entrar</button>
      )}
      {state.account !== id && (
        <button
          onClick={() => {
            props.update(s => ({ ...s, account: id }))
            props.onClose()
          }}
        >
          usar como preferida
        </button>
      )}
      <button disabled={list.length <= 1} title={list.length <= 1 ? 'Precisa ficar ao menos uma conta' : `A pasta ${a?.dir ?? ''} fica no disco`} onClick={remove}>
        remover da lista
      </button>
      {err && <div className="acc-warn">{err}</div>}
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
