import { FitAddon } from '@xterm/addon-fit'
import { SearchAddon } from '@xterm/addon-search'
import { Unicode11Addon } from '@xterm/addon-unicode11'
import { WebLinksAddon } from '@xterm/addon-web-links'
import { Terminal } from '@xterm/xterm'
import { useSyncExternalStore } from 'react'
import type { Theme } from '../../shared/themes'
import type { TermProgress, TermSpec, TermStatus } from '../../shared/types'
import { xtermTheme } from './util'

/**
 * Os xterm vivem fora do React: trocar de projeto ou de layout só move o elemento,
 * sem perder a tela nem reiniciar o processo.
 */
interface Host {
  term: Terminal
  fit: FitAddon
  search: SearchAddon
  el: HTMLDivElement
  caret: HTMLDivElement
  opened: boolean
  /** Última posição desenhada do cursor. */
  pos?: string
  /** Seleção com Shift+setas (shell): ponta fixa e ponta que anda, em células lineares do buffer. */
  sel?: { anchor: number; head: number }
}

export type CursorShape = 'bar' | 'block' | 'underline'
let cursorShape: CursorShape = 'block'

/** Tamanho de uma célula em px (API interna do xterm, estável há anos). */
function cell(term: Terminal): { w: number; h: number } | null {
  const d = (term as unknown as { _core?: { _renderService?: { dimensions?: { css?: { cell?: { width: number; height: number } } } } } })._core?._renderService?.dimensions?.css?.cell
  return d && d.width > 0 ? { w: d.width, h: d.height } : null
}

function cursorHidden(term: Terminal): boolean {
  return !!(term as unknown as { _core?: { coreService?: { isCursorHidden?: boolean } } })._core?.coreService?.isCursorHidden
}

/**
 * Cursor (bloco, barra ou sublinhado: classe no .caret) que desliza até a posição nova (em vez
 * de pular), pisca parado e fica vazado sem foco. Esconde quando o programa esconde o cursor.
 */
function moveCaret(h: Host): void {
  const c = cell(h.term)
  const screen = h.el.querySelector('.xterm-screen') as HTMLElement | null
  if (!c || !screen) return
  const b = h.term.buffer.active
  const hidden = cursorHidden(h.term) || b.viewportY !== b.baseY
  h.caret.style.display = hidden ? 'none' : ''
  h.caret.style.width = `${c.w}px`
  h.caret.style.height = `${c.h}px`
  const pos = `${screen.offsetLeft + b.cursorX * c.w}px, ${screen.offsetTop + b.cursorY * c.h}px`
  // O Claude Code redesenha a tela o tempo todo (spinner, rodapé): só a mudança de posição
  // conta como "digitando". Antes, cada redesenho reiniciava o piscar e ele nunca apagava.
  if (pos === h.pos) return
  h.pos = pos
  h.caret.style.transform = `translate(${pos})`
  typing(h)
}

/** Digitando: para de piscar até ficar parado. */
function typing(h: Host): void {
  h.caret.classList.remove('idle')
  clearTimeout((h.caret as unknown as { t?: number }).t)
  ;(h.caret as unknown as { t?: number }).t = window.setTimeout(() => h.caret.classList.add('idle'), 500)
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

/**
 * Links (http/https) na tela e no histórico, do mais novo ao mais antigo, sem repetir (até 50).
 * `rows` limita às últimas linhas (a contagem periódica não lê as 10 mil do histórico).
 */
const LINK_RE = /https?:\/\/[^\s"'<>`│─]+/g
const LINKS_MAX = 50
export function linksOf(id: string, rows = Infinity): string[] {
  const term = hosts.get(id)?.term
  if (!term) return []
  const b = term.buffer.active
  const out: string[] = []
  const seen = new Set<string>()
  // de baixo para cima, juntando as linhas quebradas (isWrapped = continuação da de cima)
  let text = ''
  const stop = Math.max(0, b.length - rows)
  for (let y = b.length - 1; y >= stop && out.length < LINKS_MAX; y--) {
    const line = b.getLine(y)
    if (!line) continue
    text = line.translateToString(true) + text
    if (line.isWrapped) continue
    const found = text.match(LINK_RE) ?? []
    text = ''
    for (let i = found.length - 1; i >= 0; i--) {
      const u = found[i]!.replace(/[.,;:!?)\]}'"]+$/, '')
      if (u.length > 10 && !seen.has(u)) {
        seen.add(u)
        out.push(u)
      }
    }
  }
  return out.slice(0, LINKS_MAX)
}

/** Quantos links cada terminal tem nas últimas linhas (recontado no máximo a cada 2 s depois de chegar saída). */
const linkCount = new Map<string, number>()
const linkTimer = new Map<string, number>()
const LINK_SCAN_MS = 2000
const LINK_COUNT_ROWS = 2000
function scheduleLinks(id: string): void {
  if (linkTimer.has(id)) return
  linkTimer.set(
    id,
    window.setTimeout(() => {
      linkTimer.delete(id)
      const n = linksOf(id, LINK_COUNT_ROWS).length
      if ((linkCount.get(id) ?? 0) === n) return
      linkCount.set(id, n)
      bump()
    }, LINK_SCAN_MS)
  )
}
export function useLinkCount(id: string | undefined): number {
  useStatuses()
  return id ? (linkCount.get(id) ?? 0) : 0
}

/** Terminal usado (foco ou digitação): o App conta para a lista de frequentes. */
let onUsed: ((id: string) => void) | undefined
export function setUsedListener(fn: (id: string) => void): void {
  onUsed = fn
}

window.sc.onTerm(e => {
  const h = hosts.get(e.id)
  if (e.data && h) {
    h.term.write(e.data)
    scheduleLinks(e.id)
  }
  if (e.status) setStatus(e.id, e.status)
  if (e.exitCode !== undefined && progress.delete(e.id)) bump()
  if (e.exitCode !== undefined && h) h.term.write(`\r\n\x1b[2m[processo saiu: ${e.exitCode}] Enter reabre.\x1b[0m\r\n`)
})

/** Progresso que o agente conta (status_update); some um pouco depois do status_done. */
const progress = new Map<string, TermProgress>()
const DONE_LINGER_MS = 6000
window.sc.onProgress(p => {
  progress.set(p.id, p)
  bump()
  if (p.done)
    setTimeout(() => {
      if (progress.get(p.id) !== p) return
      progress.delete(p.id)
      bump()
    }, DONE_LINGER_MS)
})

export function useProgress(id: string): TermProgress | undefined {
  useStatuses()
  return progress.get(id)
}

const isMac = window.sc.platform === 'darwin'

function create(spec: TermSpec): Host {
  const term = new Terminal({
    fontFamily: '"JetBrains Mono", "Cascadia Code", "SF Mono", Menlo, Consolas, monospace',
    fontSize: 13.5,
    lineHeight: 1.3,
    cursorBlink: false,
    cursorStyle: cursorShape,
    cursorInactiveStyle: 'none',
    allowProposedApi: true,
    scrollback: 10000,
    macOptionIsMeta: true,
    // Links (OSC 8) do Claude: o padrão do xterm pergunta com confirm() e abre com window.open,
    // que dá erro no Electron. Abre direto no navegador padrão (o main só aceita http/https).
    linkHandler: {
      allowNonHttpProtocols: false,
      activate: (ev, text) => {
        if (ev.type === 'click' && ev.button !== 0) return
        void window.sc.openUrl(text)
      }
    },
    theme: theme ? xtermTheme(theme) : undefined
  })
  const fit = new FitAddon()
  term.loadAddon(fit)
  // URLs soltas no texto (as do Claude em OSC 8 já passam pelo linkHandler): Ctrl/Cmd+clique abre
  term.loadAddon(
    new WebLinksAddon((ev, url) => {
      if (ev.ctrlKey || ev.metaKey) void window.sc.openUrl(url)
    })
  )
  // Caminhos de arquivo (C:\..., /Users/..., ~/...): Ctrl/Cmd+clique abre a pasta onde estão
  term.registerLinkProvider({
    provideLinks: (y, cb) => {
      const line = term.buffer.active.getLine(y - 1)?.translateToString(true)
      if (!line) return cb(undefined)
      const re = /(?<![\w/:.~-])(?:[A-Za-z]:[\\/]|~[\\/]|\/(?=[\w.-]+\/))[^\s"'<>|*?`]*[^\s"'<>|*?`.,;:)\]]/g
      const links: import('@xterm/xterm').ILink[] = []
      for (const m of line.matchAll(re)) {
        const text = m[0]
        const x = m.index! + 1
        links.push({
          text,
          range: { start: { x, y }, end: { x: x + text.length - 1, y } },
          decorations: { underline: true, pointerCursor: true },
          activate: (ev) => {
            if (ev.ctrlKey || ev.metaKey) void window.sc.revealPath(text)
          }
        })
      }
      cb(links.length ? links : undefined)
    }
  })
  const search = new SearchAddon()
  term.loadAddon(search)
  // Emojis (✅ ⚠ ❌) ocupam 2 colunas no Claude Code; sem Unicode 11 o xterm conta 1
  // e o redesenho desalinha, deixando letras soltas na tela.
  term.loadAddon(new Unicode11Addon())
  term.unicode.activeVersion = '11'
  const el = document.createElement('div')
  el.className = 'xterm-host'
  const caret = document.createElement('div')
  caret.className = `caret idle ${cursorShape}`
  el.appendChild(caret)
  term.attachCustomKeyEventHandler(ev => {
    // Shift+Enter: nova linha (como o /terminal-setup faz); Ctrl+Enter: envia.
    // Barra o keypress também: sem isso o xterm manda o \r do keypress e a mensagem vai.
    if (ev.key === 'Enter' && !ev.altKey && !ev.metaKey && (ev.shiftKey || ev.ctrlKey)) {
      if (ev.type === 'keydown') {
        ev.preventDefault()
        window.sc.write(spec.id, ev.shiftKey && !ev.ctrlKey ? (spec.agent === 'shell' ? '\r' : '\x1b\r') : '\r')
      }
      return false
    }
    if (ev.type !== 'keydown') return true
    // Ctrl/Cmd+Shift+F: busca no histórico do terminal (Ctrl+F puro é do Claude Code)
    if (ev.shiftKey && !ev.altKey && (isMac ? ev.metaKey : ev.ctrlKey) && ev.key.toLowerCase() === 'f') {
      window.dispatchEvent(new CustomEvent('sc-find', { detail: spec.id }))
      return false
    }
    // shell: Shift+setas/Home/End seleciona a partir do cursor (o Claude usa essas teclas no editor dele)
    if (spec.agent === 'shell' && shiftSelect(host, ev)) return false
    // soltar e apertar o Shift de novo continua a mesma seleção
    if (!MODS.has(ev.key) && (!ev.shiftKey || !(ev.key in NAV))) host.sel = undefined
    // Ctrl+V: deixa o navegador colar (evento paste). Assim imagem abre o anotador e texto
    // entra com bracketed paste; sem isso o xterm mandaria só ^V para o processo.
    if (!isMac && ev.ctrlKey && !ev.altKey && ev.key.toLowerCase() === 'v') return false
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
    onUsed?.(spec.id)
  })
  term.onBell(() => {
    setStatus(spec.id, 'waiting')
    window.sc.bell(spec.id)
  })
  term.onResize(({ cols, rows }) => window.sc.resize(spec.id, cols, rows))
  term.onSelectionChange(() => {
    if (!term.hasSelection()) host.sel = undefined
  })
  const host: Host = { term, fit, search, el, caret, opened: false }
  let raf = 0
  const sched = (): void => {
    cancelAnimationFrame(raf)
    raf = requestAnimationFrame(() => moveCaret(host))
  }
  term.onCursorMove(sched)
  term.onRender(sched)
  term.onScroll(sched)
  return host
}

const MODS = new Set(['Shift', 'Control', 'Alt', 'Meta'])
const NAV: Record<string, true> ={ ArrowLeft: true, ArrowRight: true, ArrowUp: true, ArrowDown: true, Home: true, End: true }

/**
 * Shift+seta: estende a seleção do xterm a partir do cursor, em vez de mandar o código da tecla.
 * Posições lineares (linha do buffer × colunas + coluna); a seleção vai da menor à maior.
 */
function shiftSelect(h: Host, ev: KeyboardEvent): boolean {
  if (!ev.shiftKey || ev.ctrlKey || ev.altKey || ev.metaKey || !(ev.key in NAV)) return false
  const { term } = h
  const b = term.buffer.active
  const cols = term.cols
  if (!h.sel || !term.hasSelection()) {
    const at = (b.baseY + b.cursorY) * cols + b.cursorX
    h.sel = { anchor: at, head: at }
  }
  const max = b.length * cols
  let head = h.sel.head
  const row = Math.floor(head / cols)
  if (ev.key === 'ArrowLeft') head -= 1
  else if (ev.key === 'ArrowRight') head += 1
  else if (ev.key === 'ArrowUp') head -= cols
  else if (ev.key === 'ArrowDown') head += cols
  else if (ev.key === 'Home') head = row * cols
  else head = row * cols + (b.getLine(row)?.translateToString(true).length ?? 0)
  head = Math.max(0, Math.min(max, head))
  h.sel.head = head
  const from = Math.min(h.sel.anchor, head)
  const len = Math.abs(head - h.sel.anchor)
  const sel = h.sel
  if (len === 0) term.clearSelection()
  else term.select(from % cols, Math.floor(from / cols), len)
  // clearSelection/select disparam onSelectionChange, que limparia a âncora
  h.sel = sel
  return true
}

/** Formato do cursor em todos os terminais (Ctrl+Shift+U troca; fica em prefs.cursor). */
export function setCursorShape(shape: CursorShape): void {
  cursorShape = shape
  for (const h of hosts.values()) {
    h.caret.classList.remove('bar', 'block', 'underline')
    h.caret.classList.add(shape)
    h.term.options.cursorStyle = shape
    typing(h)
  }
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
  if (!h.term.element) {
    h.term.open(h.el)
    h.term.textarea?.addEventListener('focus', () => {
      h!.caret.classList.remove('blur')
      onUsed?.(spec.id)
      // "terminou" vale até você voltar ao terminal; depois disso é só "pronto"
      if (status.get(spec.id) === 'done') setStatus(spec.id, 'idle')
    })
    h.term.textarea?.addEventListener('blur', () => h!.caret.classList.add('blur'))
  }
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

const FIND_OPTS = { caseSensitive: false, decorations: { matchBackground: '#665c00', activeMatchBackground: '#b58900', matchOverviewRuler: '#b58900', activeMatchColorOverviewRuler: '#ffffff', activeMatchBorder: '#ffffff' } }

/** Busca no histórico (`dir` 1 = próxima, -1 = anterior); texto vazio limpa os destaques. */
export function findInTerm(id: string, q: string, dir: 1 | -1 = 1): boolean {
  const s = hosts.get(id)?.search
  if (!s) return false
  if (!q) {
    s.clearDecorations()
    return false
  }
  return dir === 1 ? s.findNext(q, FIND_OPTS) : s.findPrevious(q, FIND_OPTS)
}

export function clearFind(id: string): void {
  hosts.get(id)?.search.clearDecorations()
}

export function focusTerm(id: string): void {
  hosts.get(id)?.term.focus()
}

export function writeInput(id: string, text: string): void {
  window.sc.write(id, text)
  focusTerm(id)
}

/** Limpa a tela antes de o main reabrir o processo (ex.: Remote Control): o Claude redesenha a conversa. */
export function resetTerm(id: string): void {
  hosts.get(id)?.term.reset()
  setStatus(id, 'idle')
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
  linkCount.delete(id)
  clearTimeout(linkTimer.get(id))
  linkTimer.delete(id)
  bump()
}

export function setTermTheme(t: Theme): void {
  theme = t
  for (const h of hosts.values()) h.term.options.theme = xtermTheme(t)
}
