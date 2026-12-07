import { contextBridge, ipcRenderer, webUtils } from 'electron'
import type { Account, AppState, Environment, Plan, TermEvent, TermSpec } from '../shared/types'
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
  open: (spec: TermSpec, cwd: string, cols: number, rows: number, restore: boolean): Promise<void> => ipcRenderer.invoke('term:open', spec, cwd, cols, rows, restore),
  reopen: (spec: TermSpec, cwd: string, cols: number, rows: number): Promise<void> => ipcRenderer.invoke('term:reopen', spec, cwd, cols, rows),
  write: (id: string, data: string): void => ipcRenderer.send('term:write', id, data),
  resize: (id: string, cols: number, rows: number): void => ipcRenderer.send('term:resize', id, cols, rows),
  kill: (id: string): void => ipcRenderer.send('term:kill', id),
  plan: (text: string, cwd: string): Promise<Plan & { prompt: string }> => ipcRenderer.invoke('plan', text, cwd),
  saveImage: (b64: string): Promise<string> => ipcRenderer.invoke('image:save', b64),
  pickFolder: (): Promise<string | null> => ipcRenderer.invoke('folder:pick'),
  pathOf: (f: File): string => webUtils.getPathForFile(f),
  setBg: (color: string, symbol?: string): void => ipcRenderer.send('window:bg', color, symbol),
  onTerm: (fn: (e: TermEvent) => void) => listen('term:event', fn),
  onFocus: (fn: (id: string) => void) => listen('term:focus', fn),
  onSwitched: (fn: (p: { id: string; account: Account }) => void) => listen('term:switched', fn),
  onSkills: (fn: (s: SkillsState) => void) => listen('skills:state', fn)
}

contextBridge.exposeInMainWorld('sc', api)
export type Api = typeof api
