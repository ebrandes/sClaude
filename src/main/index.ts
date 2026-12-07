import { BrowserWindow, Notification, app, dialog, ipcMain, shell } from 'electron'
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { Account, AppState, Environment, TermSpec } from '../shared/types'
import { themeByName } from '../shared/themes'
import { accountsInfo } from './accounts'
import { which } from './exec'
import { pruneImages, saveImage } from './images'
import { plan } from './orchestrator'
import { flushState, loadState, saveState } from './projects'
import { Terms } from './pty'
import { skillsState, syncSkills } from './skills'

let win: BrowserWindow | null = null
let state: AppState = loadState()

const send = (ch: string, payload: unknown): void => {
  if (win && !win.isDestroyed()) win.webContents.send(ch, payload)
}

const terms = new Terms(
  e => send('term:event', e),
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
    const cur = terms.specOf(id)
    if (!cur || cur.agent !== 'claude') return
    const next: Account = (cur.account ?? 'a') === 'a' ? 'b' : 'a'
    void terms.restart(id, { account: next }, sid).then(spec => spec && send('term:switched', { id, account: next }))
  }
)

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
  })
  ipcMain.handle('env:get', () => environment())
  ipcMain.handle('skills:sync', () => syncSkills(true))
  ipcMain.handle('term:open', (_e, spec: TermSpec, cwd: string, cols: number, rows: number, restore: boolean) => {
    if (terms.has(spec.id)) return
    return terms.open(spec, existsSync(cwd) ? cwd : homedir(), cols, rows, undefined, restore)
  })
  ipcMain.handle('term:reopen', (_e, spec: TermSpec, cwd: string, cols: number, rows: number) => terms.open(spec, existsSync(cwd) ? cwd : homedir(), cols, rows))
  ipcMain.on('term:write', (_e, id: string, data: string) => terms.write(id, data))
  ipcMain.on('term:resize', (_e, id: string, cols: number, rows: number) => terms.resize(id, cols, rows))
  ipcMain.on('term:kill', (_e, id: string) => terms.kill(id))
  ipcMain.handle('plan', async (_e, text: string, cwd: string) => {
    const env = await environment()
    return plan({ text, cwd, accounts: env.accounts, preferred: state.account, hasOpencode: env.hasOpencode })
  })
  ipcMain.handle('image:save', (_e, b64: string) => saveImage(b64))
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
  ipc()
  createWindow()
  pruneImages()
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
