import { execFile } from 'node:child_process'
import { Menu, Tray, clipboard, globalShortcut, nativeImage } from 'electron'
import { iconPath, log } from './paths'

/**
 * Ditado em qualquer app, pela bandeja. O atalho global do Electron não tem "soltar", então é um
 * liga/desliga: aperta para gravar, aperta de novo para parar. Quem grava e transcreve é o renderer
 * (o mesmo microfone e whisper do app, com a janela em segundo plano); o texto volta para cá e é
 * colado no app em foco: área de transferência + Ctrl+V simulado, e a área de transferência volta
 * a ser a sua depois.
 */
// Ctrl+Alt+Espaço costuma estar ocupado (o TalkFlowBy registra); com Shift fica livre e longe do AltGr do ABNT2 sozinho
export const DICTATE_KEY = 'Control+Alt+Shift+Space'
const KEY_LABEL = process.platform === 'darwin' ? '⌃⌥⇧Espaço' : 'Ctrl+Alt+Shift+Espaço'

export type DictatePhase = 'idle' | 'rec' | 'busy'

let tray: Tray | null = null
let on = false
let registered = false
let phase: DictatePhase = 'idle'
let error = ''
let hooks: { toggle: () => void; setPref: (on: boolean) => void; show: () => void; quit: () => void } | null = null
/** Claudes com Remote Control: o app fica na bandeja com a janela fechada. */
let remote = 0

/** Ícone do app na bandeja (16 px e @2x): cinza desligado, colorido ligado, bolinha vermelha gravando, âmbar transcrevendo. */
const trayIcon = (state: string): Electron.NativeImage => nativeImage.createFromPath(iconPath(`tray-${state}.png`))
const ICONS = { off: trayIcon('off'), on: trayIcon('on'), rec: trayIcon('rec'), busy: trayIcon('busy') }

function refresh(): void {
  if (!tray) return
  const icon = !on ? ICONS.off : phase === 'rec' ? ICONS.rec : phase === 'busy' ? ICONS.busy : ICONS.on
  tray.setImage(icon)
  const what = !on
    ? 'ditado em qualquer app: desligado'
    : !registered
      ? `ditado em qualquer app: o atalho ${KEY_LABEL} está ocupado por outro app`
      : phase === 'rec'
        ? `gravando… ${KEY_LABEL} para parar e colar`
        : phase === 'busy'
          ? 'transcrevendo…'
          : `ditado em qualquer app: ${KEY_LABEL} começa e para`
  const rc = remote ? `Remote Control: ${remote === 1 ? '1 terminal' : `${remote} terminais`} (o PC não dorme)` : ''
  tray.setToolTip(`sClaude${rc ? ` · ${rc}` : ''} · ${what}${error && phase === 'idle' ? ` · ${error}` : ''}`)
  tray.setContextMenu(
    Menu.buildFromTemplate([
      ...(rc ? [{ label: rc, enabled: false }, { type: 'separator' as const }] : []),
      { label: `Ditado em qualquer app (${KEY_LABEL})`, type: 'checkbox', checked: on, click: () => hooks?.setPref(!on) },
      { type: 'separator' },
      { label: 'Mostrar o sClaude', click: () => hooks?.show() },
      { label: remote ? 'Sair do sClaude (encerra o Remote Control)' : 'Sair do sClaude', click: () => hooks?.quit() }
    ])
  )
}

/** Cria o ícone da bandeja (uma vez). `setPref` grava a preferência pelo renderer, dono do state.json. */
export function initTray(h: NonNullable<typeof hooks>): void {
  hooks = h
  if (tray) return
  tray = new Tray(ICONS.off)
  tray.on('click', () => tray?.popUpContextMenu())
  refresh()
}

/** Quantos terminais com Remote Control (menu e dica da bandeja). */
export function setTrayRemote(n: number): void {
  if (n === remote) return
  remote = n
  refresh()
}

/** Preferência mudou (ou o app abriu): liga ou desliga o atalho global. */
export function setDictate(want: boolean): void {
  if (want === on) return
  on = want
  if (on) {
    registered = globalShortcut.register(DICTATE_KEY, () => hooks?.toggle())
    log(registered ? `ditado em qualquer app: ligado (${DICTATE_KEY})` : `ditado: atalho ${DICTATE_KEY} ocupado`)
  } else {
    log('ditado em qualquer app: desligado')
    if (registered) globalShortcut.unregister(DICTATE_KEY)
    registered = false
  }
  error = ''
  refresh()
}

/** O renderer conta em que pé está a gravação (ícone e dica da bandeja). */
export function setDictatePhase(p: DictatePhase, err?: string): void {
  phase = p
  if (err !== undefined) error = err
  else if (p === 'rec') error = ''
  refresh()
}

function run(file: string, args: string[], env?: NodeJS.ProcessEnv): Promise<boolean> {
  return new Promise(resolve =>
    execFile(file, args, { windowsHide: true, timeout: 20_000, env }, (err, out, stderr) => {
      if (err) log(`ditado: ${file} falhou: ${String(stderr || err).slice(-300)}`)
      else if (String(out).trim()) log(`ditado: ${String(out).trim()}`)
      resolve(!err)
    })
  )
}

/**
 * Windows, tudo num PowerShell: copia o que está na área de transferência (todos os formatos: texto,
 * imagem, arquivos…), põe o texto, espera você soltar Ctrl/Alt/Shift/Win (até 10 s; senão viraria
 * Ctrl+Alt+V), Ctrl+V pelo SendKeys do .NET e devolve a cópia, se ninguém mudou a área de transferência
 * nesse meio. As teclas vêm do GetAsyncKeyState: o ModifierKeys do .NET num console sem janela fica velho.
 * O texto vai em base64 numa variável de ambiente: nem na linha de comando, nem com acento estragado.
 */
const WIN_PASTE = [
  'Add-Type -AssemblyName System.Windows.Forms',
  '$C = [System.Windows.Forms.Clipboard]',
  '$text = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($env:SCLAUDE_PASTE_B64))',
  '$old = $C::GetDataObject(); $keep = New-Object System.Windows.Forms.DataObject; $n = 0',
  'if ($old) { foreach ($f in $old.GetFormats($false)) { try { $d = $old.GetData($f, $false); if ($d -ne $null) { $keep.SetData($f, $false, $d); $n++ } } catch {} } }',
  '$C::SetText($text)',
  `Add-Type -Namespace SC -Name K -MemberDefinition '[DllImport("user32.dll")] public static extern short GetAsyncKeyState(int k);'`,
  '$held = { foreach ($k in 0x10, 0x11, 0x12, 0x5B, 0x5C) { if ([SC.K]::GetAsyncKeyState($k) -band 0x8000) { return $true } }; $false }',
  '$w = 0; while ((& $held) -and $w -lt 10000) { Start-Sleep -Milliseconds 50; $w += 50 }',
  // sem acento: a saída do PowerShell vem na página de código do console
  'if ($w -gt 0) { "esperou $w ms pelas teclas soltas antes do Ctrl+V" }',
  "[System.Windows.Forms.SendKeys]::SendWait('^v')",
  // o app colado lê a área de transferência ao processar o Ctrl+V: espera um pouco antes de devolver
  'Start-Sleep -Milliseconds 400',
  'if ($C::GetText() -eq $text) { if ($n -gt 0) { $C::SetDataObject($keep, $true) } else { $C::Clear() } }'
].join('\n')

/**
 * Mac e Linux: o Electron põe o texto e devolve texto ou imagem; o Ctrl+V vem do System Events
 * (⌘V, pede a permissão de Acessibilidade) ou do xdotool, se existir.
 */
async function pasteElsewhere(text: string): Promise<boolean> {
  const formats = clipboard.availableFormats()
  const prevText = formats.some(f => f.startsWith('text/')) ? clipboard.readText() : undefined
  const prevImg = prevText === undefined && formats.some(f => f.startsWith('image/')) ? clipboard.readImage() : undefined
  clipboard.writeText(text)
  const ok =
    process.platform === 'darwin'
      ? await run('osascript', ['-e', 'tell application "System Events" to keystroke "v" using command down'])
      : await run('xdotool', ['key', '--clearmodifiers', 'ctrl+v'])
  await new Promise(r => setTimeout(r, 400))
  if (clipboard.readText() === text) {
    if (prevText !== undefined) clipboard.writeText(prevText)
    else if (prevImg && !prevImg.isEmpty()) clipboard.writeImage(prevImg)
    else if (!formats.length) clipboard.clear()
  }
  return ok
}

/** Cola o texto no app em foco e devolve a área de transferência como estava. */
export async function pasteText(text: string): Promise<boolean> {
  if (!text.trim()) return false
  if (process.platform !== 'win32') return pasteElsewhere(text)
  // -EncodedCommand: o script vai sem passar pelas regras de aspas da linha de comando
  return run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Sta', '-EncodedCommand', Buffer.from(WIN_PASTE, 'utf16le').toString('base64')], { ...process.env, SCLAUDE_PASTE_B64: Buffer.from(text, 'utf8').toString('base64') })
}
