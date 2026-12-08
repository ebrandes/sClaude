import { useState } from 'react'
import type { Account, AgentKind, AppState, Environment, Project } from '../../../shared/types'
import { THEMES } from '../../../shared/themes'
import { useStatuses } from '../termhost'
import { Dot } from './TermPane'
import { Editable } from './Editable'
import { sameLogin } from './Accounts'
import { accountList, switchAt, weekPct } from '../util'

function ago(ms?: number): string {
  if (!ms) return 'nunca'
  const m = Math.round((Date.now() - ms) / 60000)
  return m < 1 ? 'agora' : m < 60 ? `${m}min` : `${Math.round(m / 60)}h`
}

function resetIn(iso: string | null | undefined): string {
  if (!iso) return ''
  const m = Math.round((Date.parse(iso) - Date.now()) / 60000)
  if (m <= 0) return ''
  return m < 60 ? ` · volta em ${m} min` : ` · volta em ${Math.floor(m / 60)}h${String(m % 60).padStart(2, '0')}`
}

export function Sidebar(props: {
  state: AppState
  env: Environment | null
  activeTerm: string | null
  onSelectProject: (id: string) => void
  onAddProject: () => void
  onRemoveProject: (id: string) => void
  onRenameProject: (id: string, name: string) => void
  onRenameTerm: (id: string, title: string) => void
  onSelectTerm: (projectId: string, termId: string) => void
  onQuick: (agent: AgentKind) => void
  onTheme: (name: string) => void
  onPreferred: (a: Account) => void
  onLogin: (what: Account | 'opencode') => void
  onAccounts: () => void
  onSyncSkills: () => void
}) {
  const statuses = useStatuses()
  const { state, env } = props
  // pastas abertas na árvore além da ativa
  const [open, setOpen] = useState<Set<string>>(new Set())
  const isOpen = (p: Project): boolean => p.id === state.activeProject || open.has(p.id)
  const toggle = (id: string): void =>
    setOpen(s => {
      const n = new Set(s)
      if (n.has(id)) n.delete(id)
      else n.add(id)
      return n
    })

  return (
    <aside className="side">
      <div className="side-label">
        <span>projects</span>
        <button className="mini" title="Adicionar pasta (Ctrl+Shift+O)" onClick={props.onAddProject}>
          +
        </button>
      </div>
      <div className="tree">
        {state.projects.length === 0 && (
          <button className="empty" onClick={props.onAddProject}>
            + abrir pasta
          </button>
        )}
        {state.projects.map(p => (
          <div key={p.id} className="proj">
            <div className={`proj-row ${p.id === state.activeProject ? 'on' : ''} ${p.terms.some(t => statuses.get(t.id) === 'working') ? 'busy' : ''}`} onClick={() => props.onSelectProject(p.id)} title={p.path}>
              <span
                className="tri"
                onClick={e => {
                  e.stopPropagation()
                  if (p.id !== state.activeProject) toggle(p.id)
                }}
              >
                {isOpen(p) ? '▾' : '▸'}
              </span>
              <Editable className="proj-name" value={p.name} onSave={v => props.onRenameProject(p.id, v)} />
              <button
                className="mini x"
                title="Tirar da lista (não apaga nada)"
                onClick={e => {
                  e.stopPropagation()
                  props.onRemoveProject(p.id)
                }}
              >
                ×
              </button>
            </div>
            {isOpen(p) &&
              p.terms.map(t => (
                <div key={t.id} className={`term-row ${t.id === props.activeTerm ? 'on' : ''}`} onClick={() => props.onSelectTerm(p.id, t.id)}>
                  <Dot s={statuses.get(t.id)} />
                  <Editable className="term-name" value={t.title} onSave={v => props.onRenameTerm(t.id, v)} />
                </div>
              ))}
          </div>
        ))}
      </div>

      <div className="quick">
        <button onClick={() => props.onQuick('claude')} title="Terminal do Claude (conta preferida)">
          claude
        </button>
        <button onClick={() => props.onQuick('opencode')} disabled={!env?.hasOpencode} title={env?.hasOpencode ? 'Terminal do OpenCode' : 'OpenCode não instalado'}>
          opencode
        </button>
        <button onClick={() => props.onQuick('shell')}>shell</button>
      </div>

      <div className="side-label">
        <span>contas</span>
        <button className="mini" title="Contas: adicionar, remover, apelido, limite de troca" onClick={props.onAccounts}>
          +
        </button>
      </div>
      <div className="accts">
        {(env?.accounts ?? []).map(a => {
          const pct = weekPct(a.limit)
          const at = switchAt(state)
          const label = accountList(state).find(x => x.id === a.id)?.label
          const dup = sameLogin(env, a.id)
          return (
            <div key={a.id} className={`acct ${state.account === a.id ? 'on' : ''}`} onClick={() => props.onPreferred(a.id)} title={`${a.email ?? ''}${dup ? `\nmesmo login da conta ${dup}: dividem o mesmo limite` : ''}\nconta preferida para terminais novos; o orquestrador ainda escolhe a com mais folga`}>
              <span className="acct-id">{a.id}</span>
              <span className="acct-main">
                <span className="acct-mail">
                  {a.loggedIn ? [label, a.email ?? 'logada'].filter(Boolean).join(' · ') : 'sem login'}
                  {dup && <span className="acct-dup"> = {dup}</span>}
                </span>
                {a.loggedIn && (
                  <span className="bar">
                    <i style={{ width: `${pct}%`, background: pct >= at ? 'var(--bad)' : pct >= at - 10 ? 'var(--warn)' : 'var(--accent2)' }} />
                  </span>
                )}
              </span>
              {a.loggedIn ? (
                <span className="pct" title={`uso da semana${resetIn(a.limit?.weeklyResetsAt ?? a.limit?.resetsAt)}`}>
                  {a.limit ? `${pct}%` : '--'}
                </span>
              ) : (
                <button
                  className="link"
                  onClick={e => {
                    e.stopPropagation()
                    props.onLogin(a.id)
                  }}
                >
                  entrar
                </button>
              )}
            </div>
          )
        })}
        {env?.hasOpencode && !env.opencodeLoggedIn && (
          <div className="acct">
            <span className="acct-id">oc</span>
            <button className="link" onClick={() => props.onLogin('opencode')}>
              entrar no opencode
            </button>
          </div>
        )}
      </div>

      <div className="side-foot">
        <span title={env?.skills.error ?? 'mattpocock/skills, atualizado ao abrir'}>
          {env?.skills.count ?? 0} skills · {ago(env?.skills.updatedAt)}
          {env?.skills.error ? ' !' : ''}
        </span>
        <button className="mini" title="Atualizar skills agora" onClick={props.onSyncSkills}>
          ↻
        </button>
        <span className="grow" />
        <select value={state.theme} onChange={e => props.onTheme(e.target.value)} title="Tema">
          {THEMES.map(t => (
            <option key={t.name} value={t.name}>
              {t.name}
            </option>
          ))}
        </select>
      </div>
    </aside>
  )
}
