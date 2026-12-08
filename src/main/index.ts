import { BrowserWindow, Notification, app, dialog, ipcMain, powerSaveBlocker, shell } from 'electron'
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { ActivityItem, AppState, CockpitCtl, Environment, NetState, Plan, Project, TermEvent, TermOverview, TermSpec, TranscribeOpts } from '../shared/types'
import { themeByName } from '../shared/themes'
import { accountIds, accountsInfo, createAccount, freeAccount, limitOf, overLimit, setAccountIds, setSwitchAt, sharesProjects, switchAtPref, weekPct } from './accounts'
import { addActivity, listActivity, readActivity } from './activity'
import { clearStatus, readCockpit, readStatus, sendCockpit } from './cockpit'
import { which } from './exec'
import { pruneImages, saveImage } from './images'
import { checkNet, isOnline, markOffline, netState, watchNet } from './net'
import { plan } from './orchestrator'
import { log } from './paths'
import { flushState, loadState, saveState } from './projects'
import { Terms } from './pty'
import { skillsState, syncSkills } from './skills'
import { transcribe, voiceInfo, warmVoice } from './voice'

let win: BrowserWindow | null = null
let state: AppState = loadState()
setAccountIds(state.accounts)
setSwitchAt(state.prefs?.autoSwitchAt)

const send = (ch: string, payload: unknown): void => {
  if (win && !win.isDestroyed()) win.webContents.send(ch, payload)
}

/**
 * O PC não dorme enquanto um agente trabalha nem até 3 h depois do último uso (digitar ou um
 * agente parar): uma tarefa longa da madrugada não para no meio, e uma pausa curta não derruba nada.
 * A tela pode apagar; só a suspensão fica bloqueada.
 */
const AWAKE_MS = 3 * 60 * 60 * 1000
const working = new Set<string>()
let blocker: number | null = null
let lastUse = 0
let awakeTimer: NodeJS.Timeout | undefined
function awake(): void {
  const want = working.size > 0 || Date.now() - lastUse < AWAKE_MS
  if (want && blocker === null) blocker = powerSaveBlocker.start('prevent-app-suspension')
  else if (!want && blocker !== null) {
    powerSaveBlocker.stop(blocker)
    blocker = null
  }
}
function touch(): void {
  lastUse = Date.now()
  clearTimeout(awakeTimer)
  awakeTimer = setTimeout(awake, AWAKE_MS + 1000)
  awake()
}
function keepAwake(e: TermEvent): void {
  const was = working.has(e.id)
  if (e.status) {
    if (e.status === 'working') working.add(e.id)
    else working.delete(e.id)
  }
  if (was || e.status === 'working') touch()
  else awake()
}

/** Terminal e pasta no estado salvo (o título muda depois de aberto). */
function findTerm(id: string): { t: TermSpec; projectId: string; project: string } | undefined {
  for (const p of state.projects) {
    const t = p.terms.find(x => x.id === id)
    if (t) return { t, projectId: p.id, project: p.name }
  }
  return undefined
}

function activity(id: string, kind: ActivityItem['kind'], detail?: string): void {
  const f = findTerm(id)
  if (!f) return
  send('activity:new', addActivity({ termId: id, projectId: f.projectId, kind, title: `${f.t.title} · ${f.project}`, detail }))
}

/** Primeira linha, até ~40 letras: vira o título da aba. */
function shortTask(text: string): string {
  const line = (text.split('\n').find(l => l.trim() !== '') ?? '').replace(/\s+/g, ' ').trim()
  return line.length > 40 ? `${line.slice(0, 39).trimEnd()}…` : line
}

/**
 * Lê o cockpit de cada Claude aberto: mensagem nova vira o título da aba (o renderer respeita o
 * nome dado à mão) e turno acabado vira cartão na atividade. Na primeira leitura só anota.
 */
const seen = new Map<string, { taskAt: number; doneAt: number }>()
/** Último progresso visto por terminal (0 = nenhum ainda): a primeira leitura não vira cartão. */
const progressAt = new Map<string, number>()
function pollCockpits(): void {
  const online = isOnline()
  for (const p of state.projects)
    for (const t of p.terms) {
      if (t.agent !== 'claude' || !terms.has(t.id)) continue
      // progresso que o agente conta (MCP status_update / status_done): faixa embaixo do terminal
      const s = readStatus(t.id)
      const prevAt = progressAt.get(t.id)
      if (s && s.at !== prevAt) {
        progressAt.set(t.id, s.at)
        send('term:progress', s)
        if (s.done && prevAt !== undefined) activity(t.id, 'status', s.text || undefined)
      } else if (!s && prevAt === undefined) progressAt.set(t.id, 0)
      const c = readCockpit(t.id)
      if (!c) continue
      // sem conexão a fila do plugin espera; repete o pedido até o snapshot confirmar (vale para Claude reaberto)
      if (!!c.hold === online && Date.now() - c.at < 15_000) sendCockpit(t.id, { hold: !online })
      const cur = { taskAt: c.taskAt ?? 0, doneAt: c.doneAt ?? 0 }
      const old = seen.get(t.id)
      seen.set(t.id, cur)
      if (!old) continue
      if (cur.taskAt !== old.taskAt && c.task) {
        const title = shortTask(c.task)
        if (title) send('term:task', { id: t.id, title })
        // já vale aqui (o renderer manda o estado logo depois): o cartão abaixo sai com o nome novo
        if (title && !t.titleManual) t.title = title
      }
      if (cur.doneAt !== old.doneAt && cur.doneAt > 0 && c.doneReason !== 'aborted')
        activity(t.id, c.doneReason === 'error' || c.doneReason === 'refusal' ? 'error' : 'done', c.task ? shortTask(c.task) : undefined)
      // o turno acabou sem status_done: a faixa não fica presa
      if (cur.doneAt !== old.doneAt && s && !s.done) send('term:progress', { ...s, done: true })
    }
}

/**
 * Mensagens agendadas (AppState.scheduled, que o renderer grava): a cada 15 s manda as vencidas,
 * só com conexão e com o terminal aberto. No Claude entra na fila do cockpit (sai depois do turno
 * em andamento); no shell vai digitada com Enter. Quem tira da lista é o renderer (evento
 * `sched:sent`); `schedSent` evita mandar de novo enquanto o estado novo não chega.
 */
const schedSent = new Set<string>()
function deliverScheduled(): void {
  if (!isOnline()) return
  const now = Date.now()
  for (const m of state.scheduled ?? []) {
    if (m.at > now || schedSent.has(m.id)) continue
    const f = findTerm(m.termId)
    if (!f || f.t.archived || !terms.has(m.termId)) continue
    if (f.t.agent === 'claude') {
      const c = readCockpit(m.termId)
      // Claude sem sinal do cockpit (fechando, sem login): o pedido ficaria no arquivo sem ninguém ler
      if (!c || now - c.at > 15_000) continue
      sendCockpit(m.termId, { submit: [m.text] })
    } else terms.write(m.termId, m.text + '\r')
    schedSent.add(m.id)
    log(`agendada enviada: ${m.id} → ${m.termId}`)
    activity(m.termId, 'status', `mensagem agendada enviada: ${shortTask(m.text)}`)
    send('sched:sent', m.id)
  }
}

/** Contexto acima disto: melhor um terminal novo do que mandar mais uma tarefa para o mesmo. */
const REUSE_MAX_CTX = 120_000

/** Terminais abertos do projeto, como o orquestrador os vê (estado, modelo, contexto). */
function overview(p: Project): TermOverview[] {
  return p.terms
    .filter(t => terms.has(t.id))
    .map(t => {
      const c = t.agent === 'claude' ? readCockpit(t.id) : null
      return { id: t.id, title: t.title, agent: t.agent, model: c?.model || t.model, account: t.account, status: terms.statusOf(t.id) ?? 'exited', ctxTokens: c?.meter.ctxTokens }
    })
}

/**
 * Um Claude parado do mesmo projeto que serve para a tarefa: modelo do tier do plano, contexto
 * abaixo de ~120k, sem turno nem fila. Entre vários, o que terminou por último (continuação provável).
 */
function reuseFor(plan: Plan & { prompt: string }, p: Project): string | undefined {
  const want = plan.model
  if (plan.agent !== 'claude' || !want || !plan.prompt.trim()) return undefined
  const ok = p.terms
    .filter(t => t.agent === 'claude' && terms.has(t.id) && (terms.statusOf(t.id) === 'idle' || terms.statusOf(t.id) === 'done'))
    .map(t => ({ t, c: readCockpit(t.id) }))
    .filter(({ t, c }) => c && Date.now() - c.at < 10_000 && !c.busy && !c.queued?.length && (c.model || t.model || '').includes(want) && (c.meter.ctxTokens ?? 0) < REUSE_MAX_CTX)
    .sort((x, y) => (y.c?.doneAt ?? 0) - (x.c?.doneAt ?? 0))
  return ok[0]?.t.id
}

/** Conexão mudou: cartão na atividade e a fila de cada Claude espera (ou volta a enviar). */
function onNet(s: NetState, prev: NetState | null): void {
  send('net:state', s)
  if (!prev || prev.online === s.online) return
  log(`conexão: ${s.online ? 'online' : 'offline'}`)
  send(
    'activity:new',
    addActivity({ termId: '', kind: s.online ? 'status' : 'error', title: s.online ? 'conexão voltou' : 'sem conexão', detail: s.online ? 'a fila dos terminais volta a enviar' : 'a fila dos terminais espera a conexão voltar' })
  )
  for (const p of state.projects) for (const t of p.terms) if (t.agent === 'claude' && terms.has(t.id)) sendCockpit(t.id, { hold: !s.online })
}

const belled = new Set<string>()

const terms = new Terms(
  e => {
    if (e.status || e.exitCode !== undefined) keepAwake(e.exitCode !== undefined ? { id: e.id, status: 'exited' } : e)
    // o Claude avisa o fim do turno pelo cockpit (mais preciso); os outros pela saída parando
    // um cartão por sino: até você digitar, cada redesenho volta a "esperando" sem repetir
    if (e.status === 'waiting' && !belled.has(e.id)) {
      belled.add(e.id)
      activity(e.id, 'waiting')
    }
    else if (e.status === 'done' && findTerm(e.id)?.t.agent !== 'claude') activity(e.id, 'done')
    if (e.exitCode !== undefined && e.exitCode !== 0) activity(e.id, 'error', `saiu com código ${e.exitCode}`)
    send('term:event', e)
  },
  (spec, ms) => {
    if (win?.isFocused()) return
    const n = new Notification({ title: `${spec.title}: terminou`, body: `${Math.round(ms / 1000)}s de trabalho. Clique para abrir.`, silent: false })
    n.on('click', () => {
      win?.show()
      win?.focus()
      send('term:focus', spec.id)
    })
    n.show()
    if (process.platform === 'darwin') app.dock?.bounce('informational')
    else win?.flashFrame(true)
  },
  (id, sid) => {
    // o cockpit viu o limite passar: o sClaude escolhe a conta com folga (outro login, abaixo do limite)
    const cur = terms.specOf(id)
    if (!cur || cur.agent !== 'claude') return
    const from = cur.account ?? 'a'
    const to = freeAccount(from, switchAtPref())
    const used = `${Math.round(weekPct(limitOf(from)))}% da semana`
    if (!to) {
      activity(id, 'error', `conta ${from} em ${used} e nenhuma outra conta com folga (com outro login): continua na ${from}`)
      return
    }
    activity(id, 'status', `conta ${from} em ${used}: trocou para a conta ${to.id} (${Math.round(to.weekly)}%) e ${sharesProjects(to.id) ? 'continuou a conversa' : 'abriu uma conversa nova (a conta não vê as conversas das outras)'}`)
    void terms.restart(id, { account: to.id }, sharesProjects(to.id) ? sid : undefined).then(spec => spec && send('term:switched', { id, account: to.id }))
  }
)

/**
 * Reabrir (app abrindo ou reinício do terminal): conta salva acima do limite vai para uma com folga.
 * As conversas ficam na pasta compartilhada (linkProjects), então o --resume continua na outra conta;
 * sem o link, abre uma conversa nova e avisa.
 */
function onFreeAccount(spec: TermSpec): TermSpec {
  if (spec.agent !== 'claude') return spec
  const from = findTerm(spec.id)?.t.account ?? spec.account ?? 'a'
  const at = switchAtPref()
  if (!overLimit(limitOf(from), at)) return from === spec.account ? spec : { ...spec, account: from }
  const to = freeAccount(from, at)
  if (!to) return { ...spec, account: from }
  const resumes = sharesProjects(to.id)
  activity(spec.id, 'status', `reaberto na conta ${to.id} (${Math.round(to.weekly)}%): a conta ${from} está em ${Math.round(weekPct(limitOf(from)))}% da semana${resumes ? '' : '; conversa nova (a conta não vê as conversas das outras)'}`)
  send('term:switched', { id: spec.id, account: to.id })
  return { ...spec, account: to.id, ...(resumes ? {} : { sessionId: undefined }) }
}

async function environment(): Promise<Environment> {
  const [accounts, claude, opencode] = await Promise.all([accountsInfo(), which('claude'), which('opencode')])
  const ocAuth = [join(homedir(), '.local', 'share', 'opencode', 'auth.json'), join(process.env.APPDATA ?? '', 'opencode', 'auth.json')]
  return { accounts, hasClaude: !!claude, hasOpencode: !!opencode, opencodeLoggedIn: ocAuth.some(p => p && existsSync(p)), skills: skillsState() }
}

function createWindow(): void {
  const t = themeByName(state.theme)
  win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 760,
    minHeight: 480,
    backgroundColor: t.bg,
    title: 'sClaude',
    autoHideMenuBar: true,
    // barra de título integrada: os botões do sistema ficam por cima do cabeçalho do app
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'hidden',
    ...(process.platform === 'darwin' ? {} : { titleBarOverlay: { color: t.bg, symbolColor: t.muted, height: 38 } }),
    webPreferences: { preload: join(__dirname, '../preload/index.js'), sandbox: false, contextIsolation: true }
  })
  win.on('focus', () => win?.flashFrame(false))
  win.webContents.setWindowOpenHandler(({ url }) => {
    void shell.openExternal(url)
    return { action: 'deny' }
  })
  if (process.env.ELECTRON_RENDERER_URL) void win.loadURL(process.env.ELECTRON_RENDERER_URL)
  else void win.loadFile(join(__dirname, '../renderer/index.html'))
}

function ipc(): void {
  ipcMain.handle('state:load', () => state)
  ipcMain.on('state:save', (_e, s: AppState) => {
    state = s
    saveState(s)
    setAccountIds(s.accounts)
    const at = switchAtPref()
    setSwitchAt(s.prefs?.autoSwitchAt)
    // limite de troca mudou: vale já para os Claudes abertos (pela ponte do cockpit)
    if (switchAtPref() !== at) for (const p of s.projects) for (const t of p.terms) if (t.agent === 'claude' && terms.has(t.id)) sendCockpit(t.id, { switchAt: switchAtPref() })
  })
  ipcMain.handle('env:get', () => environment())
  ipcMain.handle('skills:sync', () => syncSkills(true))
  ipcMain.handle('term:open', (_e, spec: TermSpec, cwd: string, cols: number, rows: number, restore: boolean) => {
    if (terms.has(spec.id)) return
    clearStatus(spec.id)
    return terms.open(restore ? onFreeAccount(spec) : spec, existsSync(cwd) ? cwd : homedir(), cols, rows, undefined, restore)
  })
  ipcMain.handle('term:reopen', (_e, spec: TermSpec, cwd: string, cols: number, rows: number) => terms.open(onFreeAccount(spec), existsSync(cwd) ? cwd : homedir(), cols, rows))
  // conta nova: só cria a pasta de login (o renderer põe na lista e abre o terminal do /login)
  ipcMain.handle('account:add', () => createAccount(accountIds()))
  ipcMain.on('term:write', (_e, id: string, data: string) => {
    terms.write(id, data)
    belled.delete(id)
    touch()
  })
  ipcMain.on('term:bell', (_e, id: string) => terms.bell(id))
  ipcMain.handle('activity:list', () => listActivity())
  ipcMain.on('activity:read', (_e, ids?: string[]) => readActivity(ids))
  ipcMain.on('term:resize', (_e, id: string, cols: number, rows: number) => terms.resize(id, cols, rows))
  ipcMain.on('term:kill', (_e, id: string) => {
    terms.kill(id)
    clearStatus(id)
    keepAwake({ id, status: 'exited' })
  })
  ipcMain.handle('plan', async (_e, text: string, cwd: string, projectId?: string) => {
    const env = await environment()
    const p = await plan({ text, cwd, accounts: env.accounts, preferred: state.account, hasOpencode: env.hasOpencode, switchAt: switchAtPref() })
    const proj = state.projects.find(x => x.id === projectId)
    return proj ? { ...p, overview: overview(proj), reuse: reuseFor(p, proj) } : p
  })
  // links do terminal e site do projeto: só http/https vão para o navegador padrão
  ipcMain.handle('url:open', (_e, url: string) => {
    let u: URL
    try {
      u = new URL(String(url))
    } catch {
      return false
    }
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return false
    log(`abrir link: ${u.href}`)
    // SCLAUDE_NO_BROWSER (testes): só anota no log, não abre o navegador
    if (!process.env.SCLAUDE_NO_BROWSER) void shell.openExternal(u.href)
    return true
  })
  ipcMain.handle('image:save', (_e, b64: string) => saveImage(b64))
  ipcMain.handle('cockpit:get', (_e, id: string) => readCockpit(id))
  ipcMain.handle('cockpit:send', (_e, id: string, patch: CockpitCtl) => sendCockpit(id, patch))
  ipcMain.handle('net:get', () => netState())
  ipcMain.on('net:offline', () => markOffline())
  ipcMain.on('net:check', () => void checkNet())
  ipcMain.handle('voice:info', () => voiceInfo())
  ipcMain.handle('voice:transcribe', (_e, wav: string, opts: TranscribeOpts) => transcribe(wav, opts))
  ipcMain.handle('folder:pick', async () => {
    if (!win) return null
    const r = await dialog.showOpenDialog(win, { properties: ['openDirectory', 'createDirectory'] })
    return r.canceled ? null : (r.filePaths[0] ?? null)
  })
  ipcMain.on('window:bg', (_e, color: string, symbol?: string) => {
    win?.setBackgroundColor(color)
    if (process.platform !== 'darwin') {
      try {
        win?.setTitleBarOverlay({ color, symbolColor: symbol ?? '#888', height: 38 })
      } catch {
        /* Linux sem overlay */
      }
    }
  })
}

app.whenReady().then(() => {
  setTimeout(() => void warmVoice(), 4000)
  ipc()
  createWindow()
  pruneImages()
  setInterval(pollCockpits, 3000)
  setInterval(deliverScheduled, 15_000)
  watchNet(onNet)
  // skills em segundo plano: o app abre na hora
  void syncSkills().then(s => send('skills:state', s))
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('before-quit', () => {
  flushState()
  terms.dispose()
})
app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
