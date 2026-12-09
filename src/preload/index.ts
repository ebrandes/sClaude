import { contextBridge, ipcRenderer, webUtils } from 'electron'
import type { Account, ActivityItem, CostRow, AppState, CockpitCtl, CockpitState, Environment, NetState, Prefs, TermEvent, TermProgress, TermSpec, TranscribeOpts, VoiceInfo } from '../shared/types'
import type { SkillsState } from '../main/skills'

const listen = <T>(ch: string, fn: (p: T) => void): (() => void) => {
  const h = (_e: unknown, p: T): void => fn(p)
  ipcRenderer.on(ch, h)
  return () => ipcRenderer.removeListener(ch, h)
}

const api = {
  platform: process.platform,
  loadState: (): Promise<AppState> => ipcRenderer.invoke('state:load'),
  saveState: (s: AppState): void => ipcRenderer.send('state:save', s),
  env: (): Promise<Environment> => ipcRenderer.invoke('env:get'),
  syncSkills: (): Promise<SkillsState> => ipcRenderer.invoke('skills:sync'),
  /** Cria a pasta de login de uma conta nova; o renderer põe na lista e abre o terminal do /login. */
  addAccount: (): Promise<{ id: Account; dir: string }> => ipcRenderer.invoke('account:add'),
  /** Desconecta a conta (claude auth logout na pasta dela). */
  logout: (id: Account): Promise<{ ok: boolean; error?: string }> => ipcRenderer.invoke('account:logout', id),
  open: (spec: TermSpec, cwd: string, cols: number, rows: number, restore: boolean): Promise<void> => ipcRenderer.invoke('term:open', spec, cwd, cols, rows, restore),
  reopen: (spec: TermSpec, cwd: string, cols: number, rows: number): Promise<void> => ipcRenderer.invoke('term:reopen', spec, cwd, cols, rows),
  write: (id: string, data: string): void => ipcRenderer.send('term:write', id, data),
  bell: (id: string): void => ipcRenderer.send('term:bell', id),
  resize: (id: string, cols: number, rows: number): void => ipcRenderer.send('term:resize', id, cols, rows),
  kill: (id: string): void => ipcRenderer.send('term:kill', id),
  /** Liga ou desliga o Remote Control: o main reabre o Claude na mesma conversa. */
  setRemote: (id: string, on: boolean): Promise<boolean> => ipcRenderer.invoke('term:remote', id, on),
  /** Conta de um Claude novo: a preferida, ou outra com folga se ela passou do limite semanal. */
  pickAccount: (): Promise<{ account: Account; why: string }> => ipcRenderer.invoke('account:pick'),
  saveImage: (b64: string): Promise<string> => ipcRenderer.invoke('image:save', b64),
  cockpit: (id: string): Promise<CockpitState | null> => ipcRenderer.invoke('cockpit:get', id),
  cockpitSend: (id: string, patch: CockpitCtl): Promise<void> => ipcRenderer.invoke('cockpit:send', id, patch),
  voiceInfo: (): Promise<VoiceInfo> => ipcRenderer.invoke('voice:info'),
  transcribe: (wavBase64: string, opts: TranscribeOpts): Promise<string> => ipcRenderer.invoke('voice:transcribe', wavBase64, opts),
  /** Ditado em qualquer app: o atalho global pediu começar/parar. */
  onDictate: (fn: () => void) => listen('dictate:toggle', fn),
  dictateState: (phase: 'idle' | 'rec' | 'busy', err?: string): void => ipcRenderer.send('dictate:state', phase, err),
  /** Cola no app em foco (área de transferência + Ctrl+V simulado) e devolve a área de transferência. */
  dictatePaste: (text: string): Promise<boolean> => ipcRenderer.invoke('dictate:paste', text),
  /** A bandeja mudou uma preferência (o renderer grava no estado). */
  onPrefs: (fn: (p: Partial<Prefs>) => void) => listen('prefs:patch', fn),
  costs: (): Promise<CostRow[]> => ipcRenderer.invoke('costs:get'),
  pickFolder: (): Promise<string | null> => ipcRenderer.invoke('folder:pick'),
  /** Abre no navegador padrão (o main só aceita http/https). */
  openUrl: (url: string): Promise<boolean> => ipcRenderer.invoke('url:open', url),
  /** Abre a pasta do arquivo (ou a pasta) no gerenciador de arquivos; false se não existe neste computador. */
  revealPath: (p: string): Promise<boolean> => ipcRenderer.invoke('path:reveal', p),
  pathOf: (f: File): string => webUtils.getPathForFile(f),
  setBg: (color: string, symbol?: string): void => ipcRenderer.send('window:bg', color, symbol),
  activity: (): Promise<ActivityItem[]> => ipcRenderer.invoke('activity:list'),
  activityRead: (ids?: string[]): void => ipcRenderer.send('activity:read', ids),
  onActivity: (fn: (a: ActivityItem) => void) => listen('activity:new', fn),
  net: (): Promise<NetState | null> => ipcRenderer.invoke('net:get'),
  netOffline: (): void => ipcRenderer.send('net:offline'),
  netCheck: (): void => ipcRenderer.send('net:check'),
  onNet: (fn: (s: NetState) => void) => listen('net:state', fn),
  onProgress: (fn: (p: TermProgress) => void) => listen('term:progress', fn),
  onTask: (fn: (p: { id: string; title: string }) => void) => listen('term:task', fn),
  onTerm: (fn: (e: TermEvent) => void) => listen('term:event', fn),
  onFocus: (fn: (id: string) => void) => listen('term:focus', fn),
  /** Mensagem agendada saiu (o renderer tira da lista). */
  onSchedSent: (fn: (id: string) => void) => listen('sched:sent', fn),
  onSwitched: (fn: (p: { id: string; account: Account }) => void) => listen('term:switched', fn),
  onSkills: (fn: (s: SkillsState) => void) => listen('skills:state', fn)
}

contextBridge.exposeInMainWorld('sc', api)
export type Api = typeof api
