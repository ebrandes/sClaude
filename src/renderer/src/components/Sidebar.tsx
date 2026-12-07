import type { Account, AppState, Environment, Project } from '../../../shared/types'
import { THEMES } from '../../../shared/themes'
import { useStatuses } from '../termhost'
import { Dot } from './TermPane'

function ago(ms?: number): string {
  if (!ms) return 'nunca'
  const m = Math.round((Date.now() - ms) / 60000)
  return m < 1 ? 'agora' : m < 60 ? `há ${m} min` : `há ${Math.round(m / 60)} h`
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
  onSelectTerm: (projectId: string, termId: string) => void
  onTheme: (name: string) => void
  onPreferred: (a: Account) => void
  onLogin: (what: Account | 'opencode') => void
  onSyncSkills: () => void
}) {
  const statuses = useStatuses()
  const { state, env } = props

  const projectDot = (p: Project) => {
    const ss = p.terms.map(t => statuses.get(t.id))
    if (ss.includes('waiting')) return 'waiting'
    if (ss.includes('working')) return 'working'
    if (ss.includes('done')) return 'done'
    return 'idle'
  }

  return (
    <aside className="side">
      <div className="brand">
        s<b>Claude</b>
      </div>
      <div className="side-section">
        <div className="side-label">
          pastas
          <button className="mini" title="Adicionar pasta" onClick={props.onAddProject}>
            +
          </button>
        </div>
        {state.projects.length === 0 && (
          <button className="empty" onClick={props.onAddProject}>
            Abrir uma pasta de projeto
          </button>
        )}
        {state.projects.map(p => (
          <div key={p.id} className="proj">
            <div className={`proj-row ${p.id === state.activeProject ? 'on' : ''}`} onClick={() => props.onSelectProject(p.id)} title={p.path}>
              <Dot s={projectDot(p)} />
              <span className="proj-name">{p.name}</span>
              <span className="count">{p.terms.length || ''}</span>
              <button
                className="mini x"
                title="Remover da lista (não apaga nada)"
                onClick={e => {
                  e.stopPropagation()
                  props.onRemoveProject(p.id)
                }}
              >
                ×
              </button>
            </div>
            {p.id === state.activeProject &&
              p.terms.map(t => (
                <div key={t.id} className={`term-row ${t.id === props.activeTerm ? 'on' : ''}`} onClick={() => props.onSelectTerm(p.id, t.id)}>
                  <Dot s={statuses.get(t.id)} />
                  <span>{t.title}</span>
                </div>
              ))}
          </div>
        ))}
      </div>

      <div className="grow" />

      <div className="side-section">
        <div className="side-label">contas</div>
        {(env?.accounts ?? []).map(a => {
          const pct = Math.round(a.limit?.percent ?? 0)
          return (
            <div key={a.id} className={`acct ${state.account === a.id ? 'on' : ''}`} onClick={() => props.onPreferred(a.id)} title="Conta preferida para novos terminais (o orquestrador ainda escolhe a com mais folga)">
              <span className="acct-id">{a.id}</span>
              <span className="acct-main">
                <span className="acct-mail" title={a.email ?? ''}>
                  {a.loggedIn ? (a.email ?? 'logada') : 'sem login'}
                </span>
                {a.loggedIn && (
                  <span className="bar">
                    <i style={{ width: `${pct}%`, background: pct >= 90 ? 'var(--bad)' : pct >= 80 ? 'var(--warn)' : 'var(--good)' }} />
                  </span>
                )}
              </span>
              {a.loggedIn ? (
                <span className="pct" title={`uso do limite${resetIn(a.limit?.resetsAt)}`}>
                  {a.limit ? `${pct}%` : '—'}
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
        <div className="acct">
          <span className="acct-id">oc</span>
          {!env?.hasOpencode ? (
            <span className="muted">opencode não instalado</span>
          ) : env.opencodeLoggedIn ? (
            <span className="muted">opencode pronto</span>
          ) : (
            <button className="link" onClick={() => props.onLogin('opencode')}>
              entrar no opencode
            </button>
          )}
        </div>
      </div>

      <div className="side-section foot">
        <div className="skills" title={env?.skills.error ?? 'mattpocock/skills, atualizado ao abrir'}>
          <span>
            {env?.skills.count ?? 0} skills · {ago(env?.skills.updatedAt)}
            {env?.skills.error ? ' ⚠' : ''}
          </span>
          <button className="mini" title="Atualizar agora" onClick={props.onSyncSkills}>
            ↻
          </button>
        </div>
        <select value={state.theme} onChange={e => props.onTheme(e.target.value)} title="Tema">
          {THEMES.map(t => (
            <option key={t.name} value={t.name}>
              tema: {t.name}
            </option>
          ))}
        </select>
      </div>
    </aside>
  )
}
