import type { Theme } from '../../shared/themes'

export const newId = (): string => `t${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`

export const basename = (p: string): string => p.replace(/[\\/]+$/, '').split(/[\\/]/).pop() || p

/** Caminho para colar no terminal: com aspas se tiver espaço. */
export const quotePath = (p: string): string => (/\s/.test(p) ? `"${p}"` : p)

export function applyTheme(t: Theme): void {
  const r = document.documentElement.style
  for (const k of ['bg', 'panel', 'line', 'text', 'muted', 'accent', 'accent2', 'good', 'warn', 'bad'] as const) r.setProperty(`--${k}`, t[k])
  window.sc.setBg(t.bg, t.muted)
}

export function xtermTheme(t: Theme): Record<string, string> {
  const [black, red, green, yellow, blue, magenta, cyan, white, bBlack, bRed, bGreen, bYellow, bBlue, bMagenta, bCyan, bWhite] = t.ansi
  return {
    background: t.bg,
    foreground: t.text,
    // o cursor real é o bloco que desliza (termhost); o do xterm fica invisível
    cursor: '#00000000',
    cursorAccent: t.bg,
    selectionBackground: `${t.accent}55`,
    black, red, green, yellow, blue, magenta, cyan, white,
    brightBlack: bBlack, brightRed: bRed, brightGreen: bGreen, brightYellow: bYellow,
    brightBlue: bBlue, brightMagenta: bMagenta, brightCyan: bCyan, brightWhite: bWhite
  }
}

/** Nome de cada conta para mostrar (e-mail sem domínio); o App preenche quando lê o ambiente. */
export const accountNames: Partial<Record<string, string>> = {}
export const accountLabel = (a: string | undefined): string => {
  const id = a ?? 'a'
  const n = accountNames[id]
  return n ? `${id} · ${n}` : `conta ${id}`
}
