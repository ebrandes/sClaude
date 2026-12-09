import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { Account, AppState, Environment, Project, TermSpec } from '../../shared/types'
import { themeByName } from '../../shared/themes'
import { AccountMenu, AccountPick, AccountsModal, LoginModal } from './components/Accounts'
import { CostsModal } from './components/Costs'
import { ActivityButton } from './components/Activity'
import { Annotator } from './components/Annotator'
import { CockpitButton, CockpitPanel } from './components/Cockpit'
import { DictateAnywhere, VoiceButton, legacyVoiceLang } from './components/Voice'
import { Editable } from './components/Editable'
import { LinksButton } from './components/Links'
import { NetDot } from './components/Net'
import { RemoteButton } from './components/Remote'
import { Sidebar } from './components/Sidebar'
import { Dot, TermPane } from './components/TermPane'
import { disposeTerm, focusTerm, setCursorShape, setTermTheme, setUsedListener, useStatuses, writeInput } from './termhost'
import { accountLabel, accountList, accountNames, applyTheme, basename, newId, quotePath, withAccount } from './util'

const isMac = window.sc.platform === 'darwin'
/** Atalhos do app: ⌘ no Mac, Ctrl+Shift no resto (Ctrl sozinho é do terminal). */
const isMod = (e: KeyboardEvent): boolean => (isMac ? e.metaKey : e.ctrlKey && e.shiftKey)

/** Terminais da pasta fora os arquivados (estes ficam só na lista de arquivados). */
const live = (p: Project): TermSpec[] => p.terms.filter(t => !t.archived)
/** Uso conta no máximo uma vez por minuto por terminal (lista de frequentes). */
const USE_EVERY_MS = 60_000
/** Ctrl+Shift+U: bloco → barra → sublinhado. */
const CURSORS = ['block', 'bar', 'underline'] as const

function cols(n: number): number {
  return n <= 1 ? 1 : n <= 4 ? 2 : n <= 9 ? 3 : 4
}

export function App() {
  const [state, setState] = useState<AppState | null>(null)
  const [env, setEnv] = useState<Environment | null>(null)
  const [activeTerm, setActiveTerm] = useState<string | null>(null)
  const [maxed, setMaxed] = useState<string | null>(null)
  const [accounts, setAccounts] = useState(false)
  const [costs, setCosts] = useState(false)
  /** Login aberto (modal com terminal próprio, fora das pastas). */
  const [loginFor, setLoginFor] = useState<Account | 'opencode' | null>(null)
  /** Clique direito numa conta da barra lateral. */
  const [accMenu, setAccMenu] = useState<{ id: Account; x: number; y: number } | null>(null)
  const [annot, setAnnot] = useState<{ termId: string; src: string } | null>(null)
  const restored = useRef(new Set<string>())
  const search = useRef<HTMLInputElement>(null)
  const usedAt = useRef(new Map<string, number>())
  const statuses = useStatuses()

  // contas, CLIs, skills: a cada 30 s e logo depois de mexer nas contas
  const refreshEnv = useCallback((): void => void window.sc.env().then(setEnv), [])

  // ── carga inicial ──
  useEffect(() => {
    void window.sc.loadState().then(s => {
      for (const p of s.projects) for (const t of p.terms) restored.current.add(t.id)
      // idioma do ditado de versões antigas (localStorage) passa para as preferências
      const lang = s.prefs?.voiceLang ? undefined : legacyVoiceLang()
      if (lang) {
        s = { ...s, prefs: { ...s.prefs, voiceLang: lang } }
        window.sc.saveState(s)
      }
      // preferida fora da lista (estado antigo): volta para a lista, senão o login dela não aparece
      const listed = withAccount(s, s.account)
      if (listed !== s) {
        s = listed
        window.sc.saveState(s)
        refreshEnv()
      }
      setState(s)
    })
    refreshEnv()
    const iv = setInterval(refreshEnv, 30_000)
    const offSkills = window.sc.onSkills(skills => setEnv(e => (e ? { ...e, skills } : e)))
    return () => {
      clearInterval(iv)
      offSkills()
    }
  }, [refreshEnv])

  const update = useCallback((fn: (s: AppState) => AppState) => {
    setState(s => {
      if (!s) return s
      const n = fn(s)
      window.sc.saveState(n)
      return n
    })
  }, [])

  // troca automática de conta (limite cheio): o terminal já reabriu na outra
  useEffect(
    () =>
      window.sc.onSwitched(({ id, account }) =>
        update(s => ({ ...s, projects: s.projects.map(p => ({ ...p, terms: p.terms.map(t => (t.id === id ? { ...t, account } : t)) })) }))
      ),
    [update]
  )

  // preferência mudada pela bandeja (ditado em qualquer app)
  useEffect(() => window.sc.onPrefs(p => update(s => ({ ...s, prefs: { ...s.prefs, ...p } }))), [update])

  // mensagem agendada saiu (o main manda e avisa): sai da lista
  useEffect(() => window.sc.onSchedSent(id => update(s => ({ ...s, scheduled: s.scheduled?.filter(m => m.id !== id) }))), [update])

  /** Mapeia um terminal (por id) em todas as pastas. */
  const patchTerm = useCallback(
    (id: string, fn: (t: TermSpec) => TermSpec) => update(s => ({ ...s, projects: s.projects.map(p => ({ ...p, terms: p.terms.map(t => (t.id === id ? fn(t) : t)) })) })),
    [update]
  )

  // foco ou digitação num terminal: conta para a lista de frequentes
  useEffect(
    () =>
      setUsedListener(id => {
        const now = Date.now()
        if (now - (usedAt.current.get(id) ?? 0) < USE_EVERY_MS) return
        usedAt.current.set(id, now)
        patchTerm(id, t => ({ ...t, uses: (t.uses ?? 0) + 1, lastUsed: now }))
      }),
    [patchTerm]
  )

  /** Vai até um terminal de qualquer pasta (notificação, atividade); some se ele já fechou. */
  const goTo = useCallback(
    (id: string) => {
      const p = state?.projects.find(x => x.terms.some(t => t.id === id && !t.archived))
      if (!p) return
      update(s => ({ ...s, activeProject: p.id }))
      setActiveTerm(id)
      setMaxed(m => (m ? id : m))
      setTimeout(() => focusTerm(id), 0)
    },
    [state, update]
  )
  useEffect(() => window.sc.onFocus(goTo), [goTo])

  // a tarefa atual vira o título da aba, a menos que você tenha dado um nome
  useEffect(
    () =>
      window.sc.onTask(({ id, title }) =>
        update(s => ({ ...s, projects: s.projects.map(p => ({ ...p, terms: p.terms.map(t => (t.id === id && !t.titleManual ? { ...t, title } : t)) })) }))
      ),
    [update]
  )

  const theme = useMemo(() => themeByName(state?.theme ?? 'terminal'), [state?.theme])
  useEffect(() => {
    applyTheme(theme)
    setTermTheme(theme)
  }, [theme])

  const cursor = state?.prefs?.cursor ?? 'block'
  useEffect(() => setCursorShape(cursor), [cursor])

  const project: Project | undefined = state?.projects.find(p => p.id === state.activeProject)

  /** Pasta nova: já abre um Claude nela; pasta que já estava na lista: só vai até ela. */
  const addProject = async (): Promise<void> => {
    const path = await window.sc.pickFolder()
    if (!path) return
    const found = state?.projects.find(p => p.path === path)
    if (found) {
      update(s => ({ ...s, activeProject: found.id }))
      return
    }
    const p: Project = { id: newId(), name: basename(path), path, terms: [] }
    update(s => ({ ...s, projects: [...s.projects, p], activeProject: p.id }))
    newClaude(p.id)
  }

  const openTerm = (spec: TermSpec, projectId = state?.activeProject): void => {
    if (!projectId) return
    update(s => ({ ...s, activeProject: projectId, projects: s.projects.map(p => (p.id === projectId ? { ...p, terms: [...p.terms, spec] } : p)) }))
    setActiveTerm(spec.id)
    setMaxed(null)
  }

  /**
   * Claude novo na pasta, direto (o próprio Claude escolhe o modelo pelo router do cockpit): conta
   * preferida, ou outra com folga se ela passou do limite semanal; sem modelo fixo nem tarefa.
   */
  const newClaude = (projectId = state?.activeProject): void => {
    if (!projectId) {
      void addProject()
      return
    }
    void window.sc.pickAccount().then(({ account, why }) =>
      openTerm({ id: newId(), title: 'claude', agent: 'claude', account, sessionId: crypto.randomUUID(), why: [why] }, projectId)
    )
  }

  const closeTerm = (id: string): void => {
    disposeTerm(id)
    // as agendadas dele não teriam para onde ir
    update(s => ({ ...s, projects: s.projects.map(p => ({ ...p, terms: p.terms.filter(t => t.id !== id) })), scheduled: s.scheduled?.filter(m => m.termId !== id) }))
    if (maxed === id) setMaxed(null)
    if (activeTerm === id) setActiveTerm(null)
  }

  const renameTerm = (id: string, title: string): void => patchTerm(id, t => ({ ...t, title, titleManual: true }))

  /** Arquivar: fecha o processo como o ×, mas o terminal fica guardado (restaurar continua a conversa). */
  const archiveTerm = (id: string): void => {
    disposeTerm(id)
    restored.current.add(id)
    patchTerm(id, t => ({ ...t, archived: true }))
    if (maxed === id) setMaxed(null)
    if (activeTerm === id) setActiveTerm(null)
  }
  const restoreTerm = (id: string): void => {
    const p = state?.projects.find(x => x.terms.some(t => t.id === id))
    if (!p) return
    // reabre com --resume (o mesmo caminho de quando o app abre)
    restored.current.add(id)
    update(s => ({ ...s, activeProject: p.id, projects: s.projects.map(x => ({ ...x, terms: x.terms.map(t => (t.id === id ? { ...t, archived: undefined } : t)) })) }))
    setActiveTerm(id)
    setMaxed(null)
  }
  const clearArchived = (): void =>
    update(s => {
      const gone = new Set(s.projects.flatMap(p => p.terms.filter(t => t.archived).map(t => t.id)))
      return { ...s, projects: s.projects.map(p => ({ ...p, terms: p.terms.filter(t => !t.archived) })), scheduled: s.scheduled?.filter(m => !gone.has(m.termId)) }
    })
  const renameProject = (id: string, name: string): void => update(s => ({ ...s, projects: s.projects.map(p => (p.id === id ? { ...p, name } : p)) }))

  const removeProject = (id: string): void => {
    const p = state?.projects.find(x => x.id === id)
    const n = p ? live(p).length : 0
    if (n && !confirm(`Fechar os ${n} terminais de ${p!.name}?`)) return
    p?.terms.forEach(t => disposeTerm(t.id))
    update(s => {
      const projects = s.projects.filter(x => x.id !== id)
      const gone = new Set(p?.terms.map(t => t.id))
      return { ...s, projects, activeProject: s.activeProject === id ? projects[0]?.id : s.activeProject, scheduled: s.scheduled?.filter(m => !gone.has(m.termId)) }
    })
  }

  /** Login num modal com terminal próprio: não depende de pasta aberta (o sClaude não toca em senha). */
  const login = (what: Account | 'opencode'): void => {
    // entrar numa conta fora da lista (ex.: tirada antes) a traz de volta, senão o login some
    if (what !== 'opencode') update(s => withAccount(s, what))
    setLoginFor(what)
  }

  // ── atalhos ──
  useEffect(() => {
    const k = (e: KeyboardEvent): void => {
      if (!isMod(e)) return
      const key = e.key.toLowerCase()
      const terms = project ? live(project) : []
      if (key === 'p') {
        // busca de pastas e terminais (barra lateral)
        e.preventDefault()
        e.stopPropagation()
        search.current?.focus()
        search.current?.select()
      } else if (key === 'u') {
        // formato do cursor em todos os terminais; sem isto o Ctrl+U (apagar a linha) iria para o terminal
        e.preventDefault()
        e.stopPropagation()
        update(s => ({ ...s, prefs: { ...s.prefs, cursor: CURSORS[(CURSORS.indexOf(s.prefs?.cursor ?? 'block') + 1) % CURSORS.length] } }))
      } else if (key === 't') {
        e.preventDefault()
        newClaude()
      } else if (key === 'o') {
        e.preventDefault()
        void addProject()
      } else if (key === 'w' && activeTerm) {
        e.preventDefault()
        closeTerm(activeTerm)
      } else if (key === 'enter' && activeTerm) {
        e.preventDefault()
        setMaxed(m => (m ? null : activeTerm))
      } else if (/^[1-9]$/.test(e.key)) {
        const t = terms[Number(e.key) - 1]
        if (t) {
          e.preventDefault()
          setActiveTerm(t.id)
          if (maxed) setMaxed(t.id)
        }
      } else if (key === '[' || key === ']') {
        const list = state?.projects ?? []
        const i = list.findIndex(p => p.id === state?.activeProject)
        const next = list[(i + (key === ']' ? 1 : list.length - 1)) % Math.max(1, list.length)]
        if (next) {
          e.preventDefault()
          update(s => ({ ...s, activeProject: next.id }))
        }
      }
    }
    window.addEventListener('keydown', k, true)
    return () => window.removeEventListener('keydown', k, true)
  })

  const sendImage = async (png: string, note: string): Promise<void> => {
    if (!annot) return
    const path = await window.sc.saveImage(png)
    const spec = state?.projects.flatMap(p => p.terms).find(t => t.id === annot.termId)
    const ref = spec?.agent === 'claude' ? `@${quotePath(path)}` : quotePath(path)
    writeInput(annot.termId, `${ref} ${note ? `${note} ` : ''}`)
    setAnnot(null)
  }

  if (!state) return null
  // nome de cada conta nos rótulos: apelido, senão o e-mail sem domínio
  for (const a of accountList(state)) {
    const mail = env?.accounts.find(x => x.id === a.id)?.email
    accountNames[a.id] = a.label || mail?.split('@')[0]
  }

  const tabs = (state.view ?? 'tabs') === 'tabs'
  /** Nas abas: o terminal ativo se for desta pasta, senão o primeiro. */
  const current = (p: Project): TermSpec | undefined => live(p).find(t => t.id === activeTerm) ?? live(p)[0]
  const visibleTerms = (p: Project): TermSpec[] => {
    if (tabs) {
      const c = current(p)
      return c ? [c] : []
    }
    return maxed && live(p).some(t => t.id === maxed) ? live(p).filter(t => t.id === maxed) : live(p)
  }
  // ao abrir o app nenhum terminal tem foco ainda: vale o primeiro do projeto aberto (o da aba)
  const act = (activeTerm ? state.projects.flatMap(live).find(t => t.id === activeTerm) : undefined) ?? (project ? live(project)[0] : undefined)
  const quick = (agent: TermSpec['agent']): void => {
    if (!project) {
      void addProject()
      return
    }
    if (agent === 'claude') return newClaude()
    openTerm({ id: newId(), title: agent, agent })
  }
  const shells = state.projects.reduce((n, p) => n + live(p).length, 0)
  // painel lateral do cockpit: aberto/fechado fica no estado do app (vale para o terminal ativo)
  const panel = !!state.prefs?.cockpitPanel
  const togglePanel = (): void => update(s => ({ ...s, prefs: { ...s.prefs, cockpitPanel: !s.prefs?.cockpitPanel } }))

  return (
    <div className={`app ${isMac ? 'mac' : 'win'}`}>
      <header className="titlebar">
        <span className="brand">
          <b>❯_</b> sclaude
        </span>
        <span className="crumb">{project ? project.path : ''}</span>
        <span className="grow" />
        <NetDot />
        {project && (
          <>
            <LinksButton termId={act ? act.id : null} />
            <ActivityButton onOpen={goTo} />
            <VoiceButton termId={act ? act.id : null} prefs={state.prefs} onPrefs={p => update(s => ({ ...s, prefs: { ...s.prefs, ...p } }))} />
            <RemoteButton spec={act} status={act ? statuses.get(act.id) : undefined} onChange={(id, on) => patchTerm(id, t => ({ ...t, remote: on || undefined }))} />
            <CockpitButton spec={act} open={panel} onToggle={togglePanel} />
            <button className={`ico ${tabs ? '' : 'on'}`} title="Grade / abas" onClick={() => update(s => ({ ...s, view: tabs ? 'grid' : 'tabs' }))}>
              {tabs ? '▮▮▮' : '▭'}
            </button>
            <button className="ico" title={`Novo terminal do Claude (${isMac ? '⌘T' : 'Ctrl+Shift+T'})`} onClick={() => newClaude()}>
              + tarefa
            </button>
          </>
        )}
      </header>
      <div className="body">
        <Sidebar
          state={state}
          env={env}
          activeTerm={activeTerm}
          onSelectProject={id => update(s => ({ ...s, activeProject: id }))}
          onAddProject={() => void addProject()}
          onRemoveProject={removeProject}
          onRenameProject={renameProject}
          onRenameTerm={renameTerm}
          searchRef={search}
          onFav={id => patchTerm(id, t => ({ ...t, fav: !t.fav }))}
          onFavOnly={() => update(s => ({ ...s, prefs: { ...s.prefs, favOnly: !s.prefs?.favOnly } }))}
          onArchive={archiveTerm}
          onRestore={restoreTerm}
          onClearArchived={clearArchived}
          onProjectUrl={(id, url) => update(s => ({ ...s, projects: s.projects.map(p => (p.id === id ? { ...p, url } : p)) }))}
          onSelectTerm={(pid, tid) => {
            update(s => ({ ...s, activeProject: pid }))
            setActiveTerm(tid)
            if (maxed) setMaxed(tid)
            focusTerm(tid)
          }}
          onQuick={quick}
          onTheme={name => update(s => ({ ...s, theme: name }))}
          onPreferred={a => update(s => ({ ...s, account: a }))}
          onLogin={login}
          onAccounts={() => setAccounts(true)}
          onCosts={() => setCosts(true)}
          onAccountMenu={(id, x, y) => setAccMenu({ id, x, y })}
          onSyncSkills={() => void window.sc.syncSkills().then(skills => setEnv(e => (e ? { ...e, skills } : e)))}
        />
        <main className="main">
          {tabs && project && live(project).length > 0 && (
            <div className="tabs">
              {live(project).map(t => (
                <div
                  key={t.id}
                  className={`tab ${t.id === current(project)?.id ? 'on' : ''}`}
                  onClick={() => {
                    setActiveTerm(t.id)
                    focusTerm(t.id)
                  }}
                  onAuxClick={e => e.button === 1 && closeTerm(t.id)}
                  title={t.why?.join('\n')}
                >
                  <Dot s={statuses.get(t.id)} />
                  <Editable className="tab-name" value={t.title} onSave={v => renameTerm(t.id, v)} />
                  {t.remote && (
                    <span className="rc" title="Remote Control ligado">
                      ⌁
                    </span>
                  )}
                  <span
                    className="tab-x"
                    onClick={e => {
                      e.stopPropagation()
                      closeTerm(t.id)
                    }}
                  >
                    ×
                  </span>
                </div>
              ))}
              <div className="tab add" onClick={() => newClaude()} title="Novo terminal do Claude">
                +
              </div>
            </div>
          )}
          <div className="grids">
            {state.projects.map(p => {
              const vis = visibleTerms(p)
              const shown = p.id === state.activeProject
              return (
                <div key={p.id} className={`grid ${tabs ? 'tabbed' : ''}`} style={{ display: shown ? 'grid' : 'none', gridTemplateColumns: `repeat(${tabs ? 1 : cols(vis.length)}, minmax(0, 1fr))` }}>
                  {live(p).map(t => (
                    <TermPane
                      key={t.id}
                      spec={t}
                      cwd={p.path}
                      restore={restored.current.has(t.id)}
                      status={statuses.get(t.id)}
                      active={t.id === activeTerm || (tabs && t.id === current(p)?.id)}
                      visible={shown && vis.includes(t)}
                      bare={tabs}
                      maximized={maxed === t.id}
                      onFocus={() => setActiveTerm(t.id)}
                      onClose={() => closeTerm(t.id)}
                      onToggleMax={() => setMaxed(m => (m === t.id ? null : t.id))}
                      onImage={src => setAnnot({ termId: t.id, src })}
                    />
                  ))}
                  {shown && live(p).length === 0 && (
                    <div className="blank">
                      <p>
                        <b>❯</b> {p.name}
                      </p>
                      <button onClick={() => newClaude(p.id)}>[ + nova tarefa ]</button>
                      <span className="muted">{isMac ? '⌘T' : 'ctrl+shift+t'} · cole imagens no terminal · arraste arquivos</span>
                    </div>
                  )}
                </div>
              )
            })}
            {!project && (
              <div className="blank">
                <p>
                  <b>❯_</b> sclaude
                </p>
                <button onClick={() => void addProject()}>[ abrir uma pasta ]</button>
                <span className="muted">claude code (2 contas) + opencode · cockpit · skills sempre atualizadas</span>
              </div>
            )}
          </div>
        </main>
        {panel && project && act?.agent === 'claude' && (
          <CockpitPanel
            key={act.id}
            spec={act}
            onClose={togglePanel}
            scheduled={(state.scheduled ?? []).filter(m => m.termId === act.id)}
            onSchedule={(text, at) => update(s => ({ ...s, scheduled: [...(s.scheduled ?? []), { id: newId(), termId: act.id, text, at }] }))}
            onUnschedule={id => update(s => ({ ...s, scheduled: s.scheduled?.filter(m => m.id !== id) }))}
          />
        )}
      </div>
      <footer className="status">
        <span>
          {shells} {shells === 1 ? 'terminal' : 'terminais'}
          {act?.why?.length ? <span className="muted"> · {act.why.join(' · ')}</span> : null}
        </span>
        <span className="grow" />
        <AccountPick state={state} env={env} onPick={a => update(s => ({ ...s, account: a }))} onManage={() => setAccounts(true)} />
        <span className="muted">{project ? `${project.name} · ${act ? (act.agent === 'claude' ? accountLabel(act.account) + (act.model ? ` · ${act.model}` : '') : act.agent) : '-'}` : isMac ? '⌘T nova tarefa · ⌘O pasta' : 'ctrl+shift+t nova tarefa · ctrl+shift+o pasta'}</span>
      </footer>
      <DictateAnywhere lang={state.prefs?.voiceLang ?? 'pt'} />
      {costs && <CostsModal state={state} update={update} onClose={() => setCosts(false)} />}
      {accounts && <AccountsModal state={state} env={env} update={update} onLogin={login} onRefresh={refreshEnv} onClose={() => setAccounts(false)} />}
      {accMenu && (
        <AccountMenu {...accMenu} state={state} env={env} update={update} onLogin={login} onRefresh={refreshEnv} onClose={() => setAccMenu(null)} />
      )}
      {loginFor && <LoginModal what={loginFor} env={env} onDone={refreshEnv} onClose={() => setLoginFor(null)} />}
      {annot && <Annotator src={annot.src} onSend={(png, note) => void sendImage(png, note)} onCancel={() => setAnnot(null)} />}
    </div>
  )
}
