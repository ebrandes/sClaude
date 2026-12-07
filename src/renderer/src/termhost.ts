import { FitAddon } from '@xterm/addon-fit'
import { Terminal } from '@xterm/xterm'
import { useSyncExternalStore } from 'react'
import type { Theme } from '../../shared/themes'
import type { TermSpec, TermStatus } from '../../shared/types'
import { xtermTheme } from './util'

/**
 * Os xterm vivem fora do React: trocar de projeto ou de layout só move o elemento,
 * sem perder a tela nem reiniciar o processo.
 */
interface Host {
  term: Terminal
  fit: FitAddon
  el: HTMLDivElement
  opened: boolean
}

const hosts = new Map<string, Host>()
const status = new Map<string, TermStatus>()
const subs = new Set<() => void>()
let version = 0
let theme: Theme | undefined

const bump = (): void => {
  version++
  for (const s of subs) s()
}

export function setStatus(id: string, s: TermStatus): void {
  if (status.get(id) === s) return
  status.set(id, s)
  bump()
}

export function useStatuses(): Map<string, TermStatus> {
  useSyncExternalStore(
    cb => {
      subs.add(cb)
      return () => subs.delete(cb)
    },
    () => version
  )
  return status
}

window.sc.onTerm(e => {
  const h = hosts.get(e.id)
  if (e.data && h) h.term.write(e.data)
  if (e.status) setStatus(e.id, e.status)
  if (e.exitCode !== undefined && h) h.term.write(`\r\n\x1b[2m[processo saiu: ${e.exitCode}] Enter reabre.\x1b[0m\r\n`)
})

const isMac = window.sc.platform === 'darwin'

function create(spec: TermSpec): Host {
  const term = new Terminal({
    fontFamily: '"JetBrains Mono", "Cascadia Code", "SF Mono", Menlo, Consolas, monospace',
    fontSize: 13,
    lineHeight: 1.15,
    cursorBlink: true,
    allowProposedApi: true,
    scrollback: 10000,
    macOptionIsMeta: true,
    theme: theme ? xtermTheme(theme) : undefined
  })
  const fit = new FitAddon()
  term.loadAddon(fit)
  const el = document.createElement('div')
  el.className = 'xterm-host'
  term.attachCustomKeyEventHandler(ev => {
    if (ev.type !== 'keydown') return true
    // Shift+Enter: nova linha no Claude Code (como o /terminal-setup faz)
    if (ev.key === 'Enter' && ev.shiftKey) {
      window.sc.write(spec.id, '\x1b\r')
      return false
    }
    // Ctrl+C com seleção copia (Windows/Linux); sem seleção vai para o processo
    if (!isMac && ev.ctrlKey && !ev.shiftKey && ev.key.toLowerCase() === 'c' && term.hasSelection()) {
      void navigator.clipboard.writeText(term.getSelection())
      term.clearSelection()
      return false
    }
    if (!isMac && ev.ctrlKey && ev.shiftKey && ev.key.toLowerCase() === 'c') {
      void navigator.clipboard.writeText(term.getSelection())
      return false
    }
    return true
  })
  term.onData(d => {
    if (status.get(spec.id) === 'exited') {
      if (d === '\r') {
        setStatus(spec.id, 'idle')
        void window.sc.reopen(spec, cwdOf.get(spec.id) ?? '', term.cols, term.rows)
      }
      return
    }
    window.sc.write(spec.id, d)
  })
  term.onBell(() => setStatus(spec.id, 'waiting'))
  term.onResize(({ cols, rows }) => window.sc.resize(spec.id, cols, rows))
  return { term, fit, el, opened: false }
}

const cwdOf = new Map<string, string>()

/** Coloca o terminal no container e abre o processo na primeira vez. */
export function attach(spec: TermSpec, cwd: string, container: HTMLElement, restore: boolean): Host {
  let h = hosts.get(spec.id)
  if (!h) {
    h = create(spec)
    hosts.set(spec.id, h)
  }
  cwdOf.set(spec.id, cwd)
  if (h.el.parentElement !== container) container.appendChild(h.el)
  if (!h.term.element) h.term.open(h.el)
  refit(spec.id)
  if (!h.opened) {
    h.opened = true
    setStatus(spec.id, 'idle')
    void window.sc.open(spec, cwd, h.term.cols, h.term.rows, restore)
  }
  return h
}

export function refit(id: string): void {
  const h = hosts.get(id)
  if (!h || !h.el.isConnected || h.el.clientWidth === 0) return
  try {
    h.fit.fit()
  } catch {
    /* ainda sem layout */
  }
}

export function focusTerm(id: string): void {
  hosts.get(id)?.term.focus()
}

export function writeInput(id: string, text: string): void {
  window.sc.write(id, text)
  focusTerm(id)
}

export function restartTerm(spec: TermSpec): void {
  const h = hosts.get(spec.id)
  if (!h) return
  h.term.reset()
  setStatus(spec.id, 'idle')
  void window.sc.reopen(spec, cwdOf.get(spec.id) ?? '', h.term.cols, h.term.rows)
}

export function disposeTerm(id: string): void {
  window.sc.kill(id)
  hosts.get(id)?.term.dispose()
  hosts.delete(id)
  status.delete(id)
  bump()
}

export function setTermTheme(t: Theme): void {
  theme = t
  for (const h of hosts.values()) h.term.options.theme = xtermTheme(t)
}
