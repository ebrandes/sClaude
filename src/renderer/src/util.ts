import type { Theme } from '../../shared/themes'
import type { AppState, LimitInfo } from '../../shared/types'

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

/** Contas listadas (estado antigo sem lista: a e b). */
export const accountList = (s: AppState): { id: string; label?: string }[] => s.accounts ?? [{ id: 'a' }, { id: 'b' }]

/** Põe a conta na lista se faltar: a preferida e a que acabou de entrar não podem ficar fora da barra lateral. */
export const withAccount = (s: AppState, id: string): AppState =>
  accountList(s).some(a => a.id === id) ? s : { ...s, accounts: [...accountList(s), { id }] }

/** Limite de troca de conta (% da semana). */
export const switchAt = (s: AppState): number => s.prefs?.autoSwitchAt ?? 90

/** % semanal (registro antigo sem o semanal: o pior limite). */
export const weekPct = (l: LimitInfo | undefined): number => Math.round(l ? (l.weekly ?? l.percent) : 0)

/** Nome de cada conta para mostrar (apelido ou e-mail sem domínio); o App preenche a cada render. */
export const accountNames: Partial<Record<string, string>> = {}
export const accountLabel = (a: string | undefined): string => {
  const id = a ?? 'a'
  const n = accountNames[id]
  return n ? `${id} · ${n}` : `conta ${id}`
}
