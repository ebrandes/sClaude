import { BrowserWindow, Notification, app, dialog, globalShortcut, ipcMain, powerSaveBlocker, shell } from 'electron'
import { existsSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { Account, ActivityItem, AppState, CockpitCtl, CockpitState, Environment, NetState, TermEvent, TermSpec, TranscribeOpts } from '../shared/types'
import { themeByName } from '../shared/themes'
import { accountEmail, accountIds, accountsInfo, unlistedAccounts, createAccount, freeAccount, limitOf, logoutAccount, overLimit, pickAccount, setAccountIds, setSwitchAt, sharesProjects, switchAtPref, weekPct } from './accounts'
import { addActivity, listActivity, readActivity } from './activity'
import { costRows, flushCosts, forgetCost, trackCost } from './costs'
import { clearStatus, readCockpit, readStatus, sendCockpit } from './cockpit'
import { type DictatePhase, initTray, pasteText, setDictate, setDictatePhase, setTrayRemote } from './dictate'
import { which } from './exec'
import { pruneImages, saveImage } from './images'
import { checkNet, isOnline, markOffline, netState, watchNet } from './net'
import { iconPath, log } from './paths'
import { flushState, loadState, saveState } from './projects'
import { Terms } from './pty'
import { skillsState, syncSkills } from './skills'
import { transcribe, voiceInfo, warmVoice } from './voice'

let win: BrowserWindow | null = null
/** Saindo de verdade (menu da bandeja, ⌘Q, Windows desligando): fechar a janela não esconde mais. */
let quitting = false
/** A pergunta de fechar já está aberta (dois cliques no × não abrem duas). */
let asking = false
let state: AppState = loadState()
setAccountIds(state.accounts)
setSwitchAt(state.prefs?.autoSwitchAt)

const send = (ch: string, payload: unknown): void => {
  if (win && !win.isDestroyed()) win.webContents.send(ch, payload)
}

/**
 * O PC não dorme enquanto um agente trabalha nem até 3 h depois do último uso (digitar ou um
 * agente parar): uma tarefa longa da madrugada não para no meio, e uma pausa curta não derruba nada.
 * Com Remote Control ligado não há prazo: dormir tiraria a sessão do alcance do celular.
 * A tela pode apagar; só a suspensão fica bloqueada.
 */
const AWAKE_MS = 3 * 60 * 60 * 1000
const working = new Set<string>()
let blocker: number | null = null
let lastUse = 0
let awakeTimer: NodeJS.Timeout | undefined
function awake(): void {
  const want = working.size > 0 || Date.now() - lastUse < AWAKE_MS || terms.remoteCount() > 0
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
/** Quantos Claudes com Remote Control: segura o PC acordado e aparece na bandeja. */
let remoteShown = -1
function remoteTick(): void {
  const n = terms.remoteCount()
  if (n === remoteShown) return
  remoteShown = n
  awake()
  setTrayRemote(n)
}

/**
 * Remote Control numa conta nova: o celular só vê sessões da conta em que está logado.
 * Vira um cartão na atividade e uma linha amarela no terminal, antes do Claude desenhar.
 */
function remoteMoved(id: string, to: Account): string {
  const mail = accountEmail(to)
  const text = `Remote Control: a sessão agora está na conta ${to}${mail ? ` (${mail})` : ''}. No celular, entre nessa conta para continuar.`
  activity(id, 'waiting', text)
  return text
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
/**
 * Avisos de gasto, uma vez por terminal: teto por conversa (prefs.budgetUsd) aos 80% e ao passar;
 * e conversa grande com cache frio e mensagem na fila (a próxima regrava tudo: compactar antes sai mais barato).
 */
const spendWarned = new Map<string, number>()
function watchSpend(id: string, c: CockpitState): void {
  const budget = state.prefs?.budgetUsd ?? 0
  const usd = c.meter?.usd ?? 0
  if (budget > 0) {
    const level = usd >= budget ? 2 : usd >= budget * 0.8 ? 1 : 0
    const key = `b${id}`
    if (level > (spendWarned.get(key) ?? 0)) {
      spendWarned.set(key, level)
      activity(id, 'error', level === 2 ? `passou do teto: US$ ${usd.toFixed(2)} de US$ ${budget.toFixed(2)} nesta conversa` : `80% do teto: US$ ${usd.toFixed(2)} de US$ ${budget.toFixed(2)} nesta conversa`)
    }
  }
  const ctx = c.meter?.ctxTokens ?? 0
  const key = `c${id}`
  if (c.cache?.warm === false && ctx >= 150_000 && (c.queued?.length ?? 0) > 0 && Date.now() - (spendWarned.get(key) ?? 0) > 30 * 60_000) {
    spendWarned.set(key, Date.now())
    activity(id, 'status', `contexto de ${Math.round(ctx / 1000)}k com cache frio e mensagem na fila: a próxima regrava ${Math.round((c.cache.recacheTokens ?? ctx) / 1000)}k tokens. /compact antes sai mais barato`)
  }
}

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
      trackCost(t.id, c.meter?.usd, p.name, t.account ?? 'a')
      watchSpend(t.id, c)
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

/** Claudes que trabalhavam quando você escolheu outra conta: trocam quando o turno acaba. */
const movePending = new Map<string, Account>()

/**
 * Você escolheu outra conta na barra lateral: os Claudes abertos passam para ela, continuando a
 * conversa (se a conta vê as conversas das outras). Quem está no meio de um turno espera terminar.
 */
function moveAllTo(to: Account): void {
  movePending.clear()
  for (const p of state.projects)
    for (const t of p.terms) {
      const cur = terms.specOf(t.id)
      if (!cur || cur.agent !== 'claude' || cur.login || (cur.account ?? 'a') === to) continue
      if (terms.statusOf(t.id) === 'working') movePending.set(t.id, to)
      else moveTo(t.id, to)
    }
}

function moveTo(id: string, to: Account): void {
  movePending.delete(id)
  const cur = terms.specOf(id)
  if (!cur || cur.agent !== 'claude' || (cur.account ?? 'a') === to || terms.statusOf(id) === 'exited') return
  const from = cur.account ?? 'a'
  const resume = sharesProjects(to) ? cur.sessionId : undefined
  activity(id, 'status', `conta escolhida: trocou da ${from} para a ${to} e ${resume ? 'continuou a conversa' : 'abriu uma conversa nova (a conta não vê as conversas das outras)'}`)
  const note = cur.remote ? remoteMoved(id, to) : undefined
  void terms.restart(id, { account: to, ...(resume ? {} : { sessionId: undefined }) }, resume, note).then(spec => spec && send('term:switched', { id, account: to }))
}

const terms = new Terms(
  e => {
    if (e.status || e.exitCode !== undefined) keepAwake(e.exitCode !== undefined ? { id: e.id, status: 'exited' } : e)
    // terminou o turno: agora pode trocar para a conta escolhida
    const pend = movePending.get(e.id)
    if (pend && e.status && e.status !== 'working') queueMicrotask(() => moveTo(e.id, pend))
    if (e.exitCode !== undefined) movePending.delete(e.id)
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
    const note = cur.remote ? remoteMoved(id, to.id) : undefined
    void terms.restart(id, { account: to.id }, sharesProjects(to.id) ? sid : undefined, note).then(spec => spec && send('term:switched', { id, account: to.id }))
  }
)

/**
 * Reabrir (app abrindo ou reinício do terminal): conta salva acima do limite vai para uma com folga.
 * As conversas ficam na pasta compartilhada (linkProjects), então o --resume continua na outra conta;
 * sem o link, abre uma conversa nova e avisa. Com Remote Control, `note` avisa no terminal que a
 * sessão mudou de conta.
 */
function onFreeAccount(spec: TermSpec): { spec: TermSpec; note?: string } {
  if (spec.agent !== 'claude' || spec.login) return { spec }
  const saved = findTerm(spec.id)?.t
  // o renderer guarda o spec de quando abriu: o Remote Control ligado depois vale pelo estado salvo
  if (saved) spec = { ...spec, remote: saved.remote }
  const from = saved?.account ?? spec.account ?? 'a'
  const at = switchAtPref()
  if (!overLimit(limitOf(from), at)) return { spec: { ...spec, account: from } }
  const to = freeAccount(from, at)
  if (!to) return { spec: { ...spec, account: from } }
  const resumes = sharesProjects(to.id)
  activity(spec.id, 'status', `reaberto na conta ${to.id} (${Math.round(to.weekly)}%): a conta ${from} está em ${Math.round(weekPct(limitOf(from)))}% da semana${resumes ? '' : '; conversa nova (a conta não vê as conversas das outras)'}`)
  send('term:switched', { id: spec.id, account: to.id })
  return { spec: { ...spec, account: to.id, ...(resumes ? {} : { sessionId: undefined }) }, note: spec.remote ? remoteMoved(spec.id, to.id) : undefined }
}

/** Sair de verdade (bandeja ou a pergunta de fechar): encerra os terminais. */
function quitApp(): void {
  quitting = true
  app.quit()
}

function showWindow(): void {
  if (!win || win.isDestroyed()) createWindow()
  win?.show()
  win?.focus()
}

async function environment(): Promise<Environment> {
  const [accounts, claude, opencode] = await Promise.all([accountsInfo(), which('claude'), which('opencode')])
  const ocAuth = [join(homedir(), '.local', 'share', 'opencode', 'auth.json'), join(process.env.APPDATA ?? '', 'opencode', 'auth.json')]
  return { accounts, unlisted: unlistedAccounts(), hasClaude: !!claude, hasOpencode: !!opencode, opencodeLoggedIn: ocAuth.some(p => p && existsSync(p)), skills: skillsState() }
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
    // no Windows instalado o .exe já tem o ícone; isto vale no dev e no Linux (no mac quem manda é o .app)
    icon: iconPath('icon.png'),
    autoHideMenuBar: true,
    // barra de título integrada: os botões do sistema ficam por cima do cabeçalho do app
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'hidden',
    ...(process.platform === 'darwin' ? {} : { titleBarOverlay: { color: t.bg, symbolColor: t.muted, height: 38 } }),
    webPreferences: { preload: join(__dirname, '../preload/index.js'), sandbox: false, contextIsolation: true }
  })
  win.on('focus', () => win?.flashFrame(false))
  // Windows desligando ou saindo da sessão: fecha de verdade, sem perguntar
  win.on('session-end', () => (quitting = true))
  // fechar com Remote Control ligado: esconde na bandeja (sair mataria a sessão que o celular usa)
  win.on('close', e => {
    const n = terms.remoteCount()
    if (quitting || n === 0) return
    e.preventDefault()
    if (state.prefs?.closeToTray) {
      win?.hide()
      return
    }
    if (asking || !win) return
    asking = true
    void dialog
      .showMessageBox(win, {
        type: 'question',
        title: 'sClaude',
        message: n === 1 ? 'Um terminal está com Remote Control ligado.' : `${n} terminais estão com Remote Control ligado.`,
        detail: 'Sair encerra esses Claudes, e o celular perde o acesso. Escondido na bandeja, o sClaude continua rodando, e o PC não dorme.',
        buttons: ['Esconder na bandeja', 'Sair e encerrar', 'Cancelar'],
        defaultId: 0,
        cancelId: 2,
        checkboxLabel: 'Esconder sem perguntar da próxima vez',
        noLink: true
      })
      .then(({ response, checkboxChecked }) => {
        asking = false
        if (response === 0) {
          win?.hide()
          // a preferência é do renderer (dono do state.json): ele grava e manda o estado de volta
          if (checkboxChecked) send('prefs:patch', { closeToTray: true })
        } else if (response === 1) quitApp()
      })
  })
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
    const was = state.account
    state = s
    // conta escolhida na barra lateral: vale também para os Claudes já abertos
    if (s.account && s.account !== was) moveAllTo(s.account)
    saveState(s)
    setAccountIds(s.accounts)
    setDictate(!!s.prefs?.dictateAnywhere)
    const at = switchAtPref()
    setSwitchAt(s.prefs?.autoSwitchAt)
    // limite de troca mudou: vale já para os Claudes abertos (pela ponte do cockpit)
    if (switchAtPref() !== at) for (const p of s.projects) for (const t of p.terms) if (t.agent === 'claude' && terms.has(t.id)) sendCockpit(t.id, { switchAt: switchAtPref() })
  })
  ipcMain.handle('env:get', () => environment())
  ipcMain.handle('skills:sync', () => syncSkills(true))
  ipcMain.handle('costs:get', () => costRows())
  ipcMain.handle('term:open', (_e, spec: TermSpec, cwd: string, cols: number, rows: number, restore: boolean) => {
    if (terms.has(spec.id)) return
    clearStatus(spec.id)
    const { spec: s, note } = restore ? onFreeAccount(spec) : { spec }
    return terms.open(s, existsSync(cwd) ? cwd : homedir(), cols, rows, undefined, restore, note)
  })
  ipcMain.handle('term:reopen', (_e, spec: TermSpec, cwd: string, cols: number, rows: number) => {
    const { spec: s, note } = onFreeAccount(spec)
    return terms.open(s, existsSync(cwd) ? cwd : homedir(), cols, rows, undefined, false, note)
  })
  /**
   * Liga ou desliga o Remote Control: reabre o Claude continuando a mesma conversa (--resume).
   * O renderer só pede com o terminal parado, para não cortar um turno no meio.
   */
  ipcMain.handle('term:remote', async (_e, id: string, on: boolean) => {
    const cur = terms.specOf(id)
    // sem o id da conversa, reabrir começaria outra: não liga
    if (!cur || cur.agent !== 'claude' || !cur.sessionId) return false
    log(`remote control ${on ? 'ligado' : 'desligado'}: ${id}`)
    const spec = await terms.restart(id, { remote: on }, cur.sessionId)
    remoteTick()
    return !!spec
  })
  // conta nova: só cria a pasta de login (o renderer põe na lista e abre o terminal do /login)
  ipcMain.handle('account:add', () => createAccount(accountIds()))
  ipcMain.handle('account:logout', (_e, a: Account) => (/^[a-z0-9]+$/.test(String(a)) ? logoutAccount(a) : { ok: false, error: 'conta inválida' }))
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
    forgetCost(id)
    terms.kill(id)
    clearStatus(id)
    keepAwake({ id, status: 'exited' })
  })
  // Claude novo: conta preferida, ou outra com folga se a preferida passou do limite semanal
  ipcMain.handle('account:pick', () => pickAccount(state.account, switchAtPref()))
  // caminho clicado no terminal: abre a pasta com o arquivo selecionado (ou a própria pasta)
  ipcMain.handle('path:reveal', (_e, raw: string) => {
    let p = String(raw).replace(/^@/, '')
    if (p.startsWith('~')) p = join(homedir(), p.slice(1))
    if (!existsSync(p)) return false
    log(`mostrar caminho: ${p}`)
    if (!process.env.SCLAUDE_NO_BROWSER) {
      if (statSync(p).isDirectory()) void shell.openPath(p)
      else shell.showItemInFolder(p)
    }
    return true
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
  // ditado em qualquer app: o renderer grava e transcreve; aqui a bandeja mostra o estado e o texto é colado
  ipcMain.on('dictate:state', (_e, p: DictatePhase, err?: string) => setDictatePhase(p, err))
  ipcMain.handle('dictate:paste', (_e, text: string) => pasteText(String(text)))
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

// no Windows as notificações do app instalado só aparecem com o mesmo id do instalador
if (process.platform === 'win32') app.setAppUserModelId('dev.ebrandes.sclaude')

app.whenReady().then(() => {
  setTimeout(() => void warmVoice(), 4000)
  ipc()
  createWindow()
  initTray({
    toggle: () => send('dictate:toggle', null),
    // a preferência é do renderer (dono do state.json); ele grava e o state:save liga o atalho
    setPref: on => send('prefs:patch', { dictateAnywhere: on }),
    show: showWindow,
    quit: quitApp
  })
  setDictate(!!state.prefs?.dictateAnywhere)
  pruneImages()
  setInterval(() => {
    pollCockpits()
    remoteTick()
  }, 3000)
  setInterval(flushCosts, 30_000)
  setInterval(deliverScheduled, 15_000)
  watchNet(onNet)
  // skills em segundo plano: o app abre na hora
  const refreshSkills = (): void =>
    void syncSkills().then(s => {
      if (s.error) log(`skills: ${s.error}`)
      send('skills:state', s)
    })
  refreshSkills()
  // app aberto por dias: confere de hora em hora (o syncSkills já limita a 1 git pull por hora)
  setInterval(refreshSkills, 10 * 60 * 1000)
  // Dock no Mac: volta a janela escondida (Remote Control) ou cria uma nova
  app.on('activate', () => showWindow())
})

app.on('will-quit', () => globalShortcut.unregisterAll())
app.on('before-quit', () => {
  quitting = true
  flushState()
  flushCosts()
  terms.dispose()
})
app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
