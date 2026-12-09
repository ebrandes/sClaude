import { useEffect, useRef, useState } from 'react'
import type { Account, AgentKind, AppState, Environment, Project, TermSpec, TermStatus } from '../../../shared/types'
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

/** Mais usados e recentes: cada uso vale menos com o tempo (metade por semana). */
const FREQ_MAX = 8
function frecency(t: TermSpec, now: number): number {
  if (!t.uses || !t.lastUsed) return 0
  return t.uses * 0.5 ** ((now - t.lastUsed) / (7 * 86_400_000))
}

/** Site digitado: sem esquema vira https:// (http:// para localhost); só http/https. */
function parseUrl(v: string): string | null {
  const raw = /^[a-z][a-z0-9+.-]*:\/\//i.test(v) ? v : /^(localhost|127\.0\.0\.1)(:|\/|$)/i.test(v) ? `http://${v}` : `https://${v}`
  try {
    const u = new URL(raw)
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.href : null
  } catch {
    return null
  }
}

type Hit = { p: Project; t?: TermSpec }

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
  searchRef: React.RefObject<HTMLInputElement>
  onFav: (termId: string) => void
  onFavOnly: () => void
  onArchive: (termId: string) => void
  onRestore: (termId: string) => void
  onClearArchived: () => void
  onProjectUrl: (projectId: string, url: string | undefined) => void
  onQuick: (agent: AgentKind) => void
  onTheme: (name: string) => void
  onPreferred: (a: Account) => void
  onLogin: (what: Account | 'opencode') => void
  onAccounts: () => void
  onCosts: () => void
  /** Clique direito numa conta: entrar com outro usuário, desconectar, remover. */
  onAccountMenu: (id: Account, x: number, y: number) => void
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

  const favOnly = !!state.prefs?.favOnly
  const [freq, setFreq] = useState(false)
  const [showArch, setShowArch] = useState(false)
  const [clearAsk, setClearAsk] = useState(false)
  // site do projeto: pasta em edição, texto e erro
  const [urlEdit, setUrlEdit] = useState<string | null>(null)
  const [urlDraft, setUrlDraft] = useState('')
  const [urlErr, setUrlErr] = useState('')

  // ── busca: pastas (nome, caminho) e terminais (título) ──
  const [q, setQ] = useState('')
  const [sel, setSel] = useState(0)
  const hitsBox = useRef<HTMLDivElement>(null)
  const needle = q.trim().toLowerCase()
  const hits: Hit[] = []
  if (needle)
    for (const p of state.projects) {
      if (`${p.name} ${p.path}`.toLowerCase().includes(needle)) hits.push({ p })
      for (const t of p.terms) if (!t.archived && t.title.toLowerCase().includes(needle)) hits.push({ p, t })
    }
  useEffect(() => setSel(0), [needle])
  useEffect(() => {
    hitsBox.current?.querySelector('.sel')?.scrollIntoView({ block: 'nearest' })
  }, [sel])
  const go = (h: Hit | undefined): void => {
    if (!h) return
    setQ('')
    if (h.t) props.onSelectTerm(h.p.id, h.t.id)
    else {
      props.onSelectProject(h.p.id)
      props.searchRef.current?.blur()
    }
  }

  /** Terminais da pasta na árvore: sem os arquivados, fixados primeiro (a ordem das abas não muda). */
  const rows = (p: Project): TermSpec[] => {
    const l = p.terms.filter(t => !t.archived && (!favOnly || t.fav))
    return [...l.filter(t => t.fav), ...l.filter(t => !t.fav)]
  }
  /**
   * Estado da pasta, pelo terminal que mais pede atenção: esperando você > trabalhando > terminou.
   * "Terminou" do terminal aberto agora não conta (você já está vendo).
   */
  const projStatus = (p: Project): TermStatus | undefined => {
    const live = p.terms.filter(t => !t.archived)
    const has = (s: TermStatus, skipActive = false): boolean => live.some(t => statuses.get(t.id) === s && !(skipActive && t.id === props.activeTerm))
    if (has('waiting')) return 'waiting'
    if (has('working')) return 'working'
    if (has('done', true)) return 'done'
    return undefined
  }
  const now = Date.now()
  const frequent = state.projects
    .flatMap(p => p.terms.filter(t => !t.archived).map(t => ({ p, t, f: frecency(t, now) })))
    .filter(x => x.f > 0)
    .sort((a, b) => b.f - a.f)
    .slice(0, FREQ_MAX)
  const archived = state.projects.flatMap(p => p.terms.filter(t => t.archived).map(t => ({ p, t })))

  const saveUrl = (id: string): void => {
    const v = urlDraft.trim()
    if (!v) {
      props.onProjectUrl(id, undefined)
      setUrlEdit(null)
      return
    }
    const u = parseUrl(v)
    if (!u) {
      setUrlErr('endereço inválido: use http:// ou https://')
      return
    }
    props.onProjectUrl(id, u)
    setUrlEdit(null)
  }
  const editUrl = (p: Project): void => {
    setUrlEdit(p.id)
    setUrlDraft(p.url ?? '')
    setUrlErr('')
  }

  const termRow = (p: Project, t: TermSpec) => (
    <div key={t.id} className={`term-row ${t.id === props.activeTerm ? 'on' : ''}`} onClick={() => props.onSelectTerm(p.id, t.id)}>
      <Dot s={statuses.get(t.id)} />
      <Editable className="term-name" value={t.title} onSave={v => props.onRenameTerm(t.id, v)} />
      <span className="grow" />
      <button
        className={`mini star ${t.fav ? 'on' : ''}`}
        title={t.fav ? 'Desafixar' : 'Fixar (aparece primeiro; filtro "só fixados")'}
        onClick={e => {
          e.stopPropagation()
          props.onFav(t.id)
        }}
      >
        {t.fav ? '★' : '☆'}
      </button>
      <button
        className="mini hov"
        title="Arquivar: fecha o processo e guarda em arquivados (restaurar continua a conversa)"
        onClick={e => {
          e.stopPropagation()
          props.onArchive(t.id)
        }}
      >
        ⇣
      </button>
    </div>
  )

  return (
    <aside className="side">
      <div className="side-search">
        <input
          ref={props.searchRef}
          placeholder="buscar  ctrl+shift+p"
          value={q}
          onChange={e => setQ(e.target.value)}
          onKeyDown={e => {
            e.stopPropagation()
            if (e.key === 'ArrowDown') {
              e.preventDefault()
              setSel(i => Math.min(i + 1, hits.length - 1))
            } else if (e.key === 'ArrowUp') {
              e.preventDefault()
              setSel(i => Math.max(i - 1, 0))
            } else if (e.key === 'Enter') go(hits[sel])
            else if (e.key === 'Escape') {
              if (q) setQ('')
              else e.currentTarget.blur()
            }
          }}
        />
      </div>
      <div className="side-tools">
        <button className={`toggle ${freq ? 'on' : ''}`} title="Mais usados e recentes, de todas as pastas" onClick={() => setFreq(f => !f)}>
          ★ frequentes
        </button>
        <button className={`toggle ${favOnly ? 'on' : ''}`} title="Mostrar só os terminais fixados (★)" onClick={props.onFavOnly}>
          só fixados
        </button>
      </div>
      <div className="side-label">
        <span>projects</span>
        <button className="mini" title="Adicionar pasta (Ctrl+Shift+O)" onClick={props.onAddProject}>
          +
        </button>
      </div>
      {needle ? (
        <div className="tree" ref={hitsBox}>
          {hits.length === 0 && <div className="side-note muted">nada encontrado</div>}
          {hits.map((h, i) => (
            <div key={h.t ? h.t.id : h.p.id} className={`${h.t ? 'term-row hit' : 'proj-row'} ${i === sel ? 'sel' : ''}`} onMouseEnter={() => setSel(i)} onClick={() => go(h)} title={h.p.path}>
              {h.t ? <Dot s={statuses.get(h.t.id)} /> : <span className="tri">▸</span>}
              <span className={h.t ? 'term-name' : 'proj-name'}>{h.t ? h.t.title : h.p.name}</span>
              {h.t && <span className="muted hit-proj">{h.p.name}</span>}
            </div>
          ))}
        </div>
      ) : (
      <div className="tree">
        {freq && (
          <div className="freq">
            <div className="side-note muted">★ frequentes</div>
            {frequent.length === 0 && <div className="side-note muted">nada ainda: os terminais que você mais usa aparecem aqui</div>}
            {frequent.map(({ p, t }) => (
              <div key={t.id} className={`term-row hit ${t.id === props.activeTerm ? 'on' : ''}`} onClick={() => props.onSelectTerm(p.id, t.id)} title={`${t.uses ?? 0} usos · ${p.path}`}>
                <Dot s={statuses.get(t.id)} />
                <span className="term-name">{t.title}</span>
                <span className="muted hit-proj">{p.name}</span>
              </div>
            ))}
          </div>
        )}
        {state.projects.length === 0 && (
          <button className="empty" onClick={props.onAddProject}>
            + abrir pasta
          </button>
        )}
        {state.projects.map(p => (
          <div key={p.id} className="proj">
            <div className={`proj-row ${p.id === state.activeProject ? 'on' : ''} ${projStatus(p) === 'waiting' ? 'ask' : ''}`} onClick={() => props.onSelectProject(p.id)} title={p.path}>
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
              {projStatus(p) && <Dot s={projStatus(p)} />}
              <button
                className={`mini globe ${p.url ? 'has' : ''}`}
                title={p.url ? `${p.url}\nclique: abrir · clique direito: editar` : 'Site do projeto: definir'}
                onClick={e => {
                  e.stopPropagation()
                  if (p.url) void window.sc.openUrl(p.url)
                  else editUrl(p)
                }}
                onContextMenu={e => {
                  e.preventDefault()
                  e.stopPropagation()
                  editUrl(p)
                }}
              >
                ◍
              </button>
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
            {urlEdit === p.id && (
              <div className="url-edit">
                <input
                  autoFocus
                  placeholder="https://… (vazio tira)"
                  value={urlDraft}
                  onChange={e => {
                    setUrlDraft(e.target.value)
                    setUrlErr('')
                  }}
                  onBlur={() => setUrlEdit(null)}
                  onKeyDown={e => {
                    e.stopPropagation()
                    if (e.key === 'Enter') saveUrl(p.id)
                    else if (e.key === 'Escape') setUrlEdit(null)
                  }}
                />
                {urlErr && <span className="url-err">{urlErr}</span>}
              </div>
            )}
            {isOpen(p) && rows(p).map(t => termRow(p, t))}
          </div>
        ))}
        {archived.length > 0 && (
          <div className="arch">
            <div className="side-note muted arch-head" onClick={() => setShowArch(o => !o)}>
              {showArch ? '▾' : '▸'} arquivados ({archived.length})
            </div>
            {showArch && (
              <>
                {archived.map(({ p, t }) => (
                  <div key={t.id} className="term-row hit" title={p.path}>
                    <span className="term-name">{t.title}</span>
                    <span className="muted hit-proj">{p.name}</span>
                    <button className="link" title="Reabrir (continua a conversa)" onClick={() => props.onRestore(t.id)}>
                      restaurar
                    </button>
                  </div>
                ))}
                <div className="side-note">
                  {clearAsk ? (
                    <>
                      <span className="muted">apagar {archived.length} da lista? </span>
                      <button
                        className="link bad"
                        onClick={() => {
                          props.onClearArchived()
                          setClearAsk(false)
                        }}
                      >
                        sim
                      </button>{' '}
                      <button className="link" onClick={() => setClearAsk(false)}>
                        não
                      </button>
                    </>
                  ) : (
                    <button className="link" onClick={() => setClearAsk(true)}>
                      limpar arquivados
                    </button>
                  )}
                </div>
              </>
            )}
          </div>
        )}
      </div>
      )}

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
        <span>
          <button className="mini" title="Custos: hoje, 7 e 30 dias, por projeto e conta; teto por conversa" onClick={props.onCosts}>
            $
          </button>
          <button className="mini" title="Contas: adicionar, remover, apelido, limite de troca" onClick={props.onAccounts}>
            +
          </button>
        </span>
      </div>
      <div className="accts">
        {(env?.accounts ?? []).map(a => {
          const pct = weekPct(a.limit)
          const at = switchAt(state)
          const label = accountList(state).find(x => x.id === a.id)?.label
          const dup = sameLogin(env, a.id)
          return (
            <div key={a.id} className={`acct ${state.account === a.id ? 'on' : ''}`} onClick={() => props.onPreferred(a.id)}
              onContextMenu={e => {
                e.preventDefault()
                props.onAccountMenu(a.id, e.clientX, e.clientY)
              }}
              title={`${a.email ?? ''}${dup ? `\nmesmo login da conta ${dup}: dividem o mesmo limite` : ''}\nclique: passa os Claudes abertos (os que estão respondendo, ao terminar) e os novos para esta conta; acima do limite de troca, um terminal novo vai para uma com folga\nclique direito: entrar com outro usuário, desconectar, remover`}>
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
