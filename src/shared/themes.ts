/** Temas próprios do sClaude. Cada um pinta a interface e o xterm. */
export interface Theme {
  name: string
  bg: string
  panel: string
  line: string
  text: string
  muted: string
  accent: string
  accent2: string
  good: string
  warn: string
  bad: string
  /** As 16 cores ANSI do terminal: preto, vermelho, verde, amarelo, azul, magenta, ciano, branco (normal e claro). */
  ansi: [string, string, string, string, string, string, string, string, string, string, string, string, string, string, string, string]
}

const base16 = (b: string, r: string, g: string, y: string, bl: string, m: string, c: string, w: string): Theme['ansi'] => [
  b, r, g, y, bl, m, c, w, b, r, g, y, bl, m, c, w
]

export const THEMES: Theme[] = [
  {
    name: 'terminal', bg: '#0a0a0b', panel: '#0e0e10', line: '#26262a', text: '#e4e4e7', muted: '#7a7a82',
    accent: '#8b7cf6', accent2: '#2dd4e6', good: '#4ade80', warn: '#fbbf24', bad: '#f87171',
    ansi: base16('#3a3a40', '#f87171', '#4ade80', '#fbbf24', '#8b7cf6', '#c084fc', '#2dd4e6', '#e4e4e7')
  },
  {
    name: 'noite', bg: '#0b0b10', panel: '#111118', line: '#22222e', text: '#e6e6ef', muted: '#7d7d92',
    accent: '#8b7cff', accent2: '#22d3ee', good: '#4ade80', warn: '#fbbf24', bad: '#f87171',
    ansi: base16('#3a3a4a', '#f87171', '#4ade80', '#fbbf24', '#8b7cff', '#e879f9', '#22d3ee', '#e6e6ef')
  },
  {
    name: 'grafite', bg: '#16181d', panel: '#1c1f26', line: '#2b2f38', text: '#d7dce2', muted: '#8b949e',
    accent: '#58a6ff', accent2: '#7ee787', good: '#7ee787', warn: '#e3b341', bad: '#ff7b72',
    ansi: base16('#3b4252', '#ff7b72', '#7ee787', '#e3b341', '#58a6ff', '#d2a8ff', '#56d4dd', '#d7dce2')
  },
  {
    name: 'coral', bg: '#141110', panel: '#1c1816', line: '#2e2724', text: '#ece5df', muted: '#9a918a',
    accent: '#e8836b', accent2: '#f2c46d', good: '#a3d9a5', warn: '#f2c46d', bad: '#ef6f6c',
    ansi: base16('#3d3633', '#ef6f6c', '#a3d9a5', '#f2c46d', '#7fb4e8', '#d79ad9', '#79d1c3', '#ece5df')
  },
  {
    name: 'nord', bg: '#242933', panel: '#2e3440', line: '#3b4252', text: '#eceff4', muted: '#8890a0',
    accent: '#88c0d0', accent2: '#b48ead', good: '#a3be8c', warn: '#ebcb8b', bad: '#bf616a',
    ansi: base16('#3b4252', '#bf616a', '#a3be8c', '#ebcb8b', '#81a1c1', '#b48ead', '#88c0d0', '#e5e9f0')
  },
  {
    name: 'rosa', bg: '#15131f', panel: '#1b1927', line: '#2a2739', text: '#e0def4', muted: '#908caa',
    accent: '#c4a7e7', accent2: '#ebbcba', good: '#9ccfd8', warn: '#f6c177', bad: '#eb6f92',
    ansi: base16('#26233a', '#eb6f92', '#9ccfd8', '#f6c177', '#31748f', '#c4a7e7', '#ebbcba', '#e0def4')
  },
  {
    name: 'papel', bg: '#f6f3ee', panel: '#ece8e1', line: '#d8d2c8', text: '#24211d', muted: '#6d665c',
    accent: '#3b5bdb', accent2: '#0c8599', good: '#2b8a3e', warn: '#b7791f', bad: '#c92a2a',
    ansi: base16('#24211d', '#c92a2a', '#2b8a3e', '#b7791f', '#3b5bdb', '#9c36b5', '#0c8599', '#6d665c')
  }
]

export const themeByName = (name: string): Theme => THEMES.find(t => t.name === name) ?? (THEMES[0] as Theme)
