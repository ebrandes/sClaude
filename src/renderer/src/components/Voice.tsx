import { useEffect, useRef, useState } from 'react'
import type { VoiceInfo, VoiceLang } from '../../../shared/types'
import { live, type Live } from '../voice'
import { focusTerm } from '../termhost'

type Phase = 'idle' | 'rec' | 'busy'

const isMac = window.sc.platform === 'darwin'
/** Segurar só os modificadores por este tempo começa a gravar (Ctrl+Alt+tecla segue sendo atalho). */
const HOLD_MS = 220

const LANGS: { id: VoiceLang; label: string; short: string }[] = [
  { id: 'pt', label: 'português (Brasil)', short: 'pt-BR' },
  { id: 'en', label: 'inglês', short: 'en' },
  { id: 'es', label: 'espanhol', short: 'es' },
  { id: 'auto', label: 'detectar sozinho', short: 'auto' }
]
const LANG_KEY = 'sclaude.voiceLang'
const savedLang = (): VoiceLang => {
  const v = localStorage.getItem(LANG_KEY)
  return LANGS.some(l => l.id === v) ? (v as VoiceLang) : 'pt'
}

/**
 * Falar com o terminal. Segure Ctrl+Alt (⌃⌥ no Mac) e fale: o texto vai aparecendo no campo do
 * terminal enquanto você fala (a prévia é corrigida no lugar) e, a cada pausa, a frase é trocada
 * pela versão definitiva, mais precisa. Com Shift junto, ao soltar a mensagem também é enviada.
 * Clique no botão para gravar sem segurar.
 */
export function VoiceButton({ termId }: { termId: string | null }) {
  const [phase, setPhase] = useState<Phase>('idle')
  const [info, setInfo] = useState<VoiceInfo | null>(null)
  const [msg, setMsg] = useState('')
  const [partial, setPartial] = useState('')
  const [level, setLevel] = useState(0)
  const [lang, setLang] = useState<VoiceLang>(savedLang)
  const [menu, setMenu] = useState(false)
  const langRef = useRef(lang)
  langRef.current = lang
  /** Prévia já digitada no terminal para o trecho em andamento (é apagada e reescrita). */
  const shown = useRef('')
  const rec = useRef<Promise<Live> | null>(null)
  const target = useRef<string | null>(null)
  const phaseRef = useRef<Phase>('idle')
  phaseRef.current = phase
  /** Gravação começou pelo atalho: soltar para. Pelo clique, só outro clique para. */
  const held = useRef(false)
  const submit = useRef(false)
  const holdTimer = useRef<number | undefined>(undefined)
  const termRef = useRef(termId)
  termRef.current = termId

  useEffect(() => void window.sc.voiceInfo().then(setInfo), [])

  const start = (): void => {
    if (phaseRef.current !== 'idle') return
    const id = termRef.current
    if (!id) {
      setMsg('abra um terminal primeiro')
      return
    }
    if (info && !info.ok) {
      setMsg(info.reason ?? 'voz indisponível')
      return
    }
    setMsg('')
    setPartial('')
    target.current = id
    phaseRef.current = 'rec'
    setPhase('rec')
    // guarda a promessa: soltar o atalho antes do microfone abrir ainda para a gravação
    shown.current = ''
    focusTerm(id)
    const p = live({
      transcribe: (wav, final) => window.sc.transcribe(wav, { lang: langRef.current, final }),
      onFinal: text => {
        // null: a transcrição falhou, a prévia fica; '': era ruído, a prévia sai
        if (text === null) retype(shown.current ? `${shown.current} ` : '')
        else retype(text ? `${text} ` : '')
        shown.current = ''
      },
      onPartial: text => {
        setPartial(text)
        if (text) retype(text)
      },
      onLevel: setLevel,
      onError: setMsg
    })
    rec.current = p
    p.catch(err => {
      rec.current = null
      phaseRef.current = 'idle'
      setPhase('idle')
      setMsg(`sem microfone: ${String(err).replace(/^\w*Error:\s*/, '')}`)
    })
  }

  /** Troca no terminal a prévia digitada por `next`: apaga só a parte que mudou. */
  const retype = (next: string): void => {
    const id = target.current
    if (!id) return
    const a = Array.from(shown.current)
    const b = Array.from(next)
    let i = 0
    while (i < a.length && i < b.length && a[i] === b[i]) i++
    const out = '\x7f'.repeat(a.length - i) + b.slice(i).join('')
    if (out) window.sc.write(id, out)
    shown.current = next
  }

  const stop = async (): Promise<void> => {
    const p = rec.current
    if (phaseRef.current !== 'rec' || !p) return
    rec.current = null
    phaseRef.current = 'busy'
    setPhase('busy')
    const send = submit.current
    submit.current = false
    try {
      const r = await p
      await r.stop()
      if (send && target.current) window.sc.write(target.current, '\r')
    } catch {
      /* o erro já apareceu */
    } finally {
      setPartial('')
      setLevel(0)
      phaseRef.current = 'idle'
      setPhase('idle')
    }
  }

  // segurar Ctrl+Alt grava; soltar transcreve o resto; Shift junto envia
  useEffect(() => {
    const combo = (e: KeyboardEvent): boolean =>
      // AltGr (teclado ABNT2) chega como Ctrl+Alt: não é o atalho
      (isMac ? e.ctrlKey && e.altKey : e.ctrlKey && e.altKey && !e.getModifierState('AltGraph')) && !e.metaKey
    const isMod = (k: string): boolean => k === 'Control' || k === 'Alt' || k === 'Shift'
    const down = (e: KeyboardEvent): void => {
      if (!isMod(e.key)) {
        // outra tecla: era um atalho (Ctrl+Alt+X), não ditado
        clearTimeout(holdTimer.current)
        holdTimer.current = undefined
        if (held.current && phaseRef.current === 'rec') {
          held.current = false
          void rec.current?.then(r => r.cancel())
          rec.current = null
          retype('')
          phaseRef.current = 'idle'
          setPhase('idle')
          setPartial('')
        }
        return
      }
      if (e.shiftKey && held.current) submit.current = true
      if (!combo(e) || e.repeat || phaseRef.current !== 'idle' || holdTimer.current) return
      holdTimer.current = window.setTimeout(() => {
        holdTimer.current = undefined
        held.current = true
        submit.current = false
        start()
      }, HOLD_MS)
    }
    const up = (e: KeyboardEvent): void => {
      if (e.key !== 'Control' && e.key !== 'Alt') return
      clearTimeout(holdTimer.current)
      holdTimer.current = undefined
      if (held.current && phaseRef.current === 'rec') {
        held.current = false
        if (e.shiftKey) submit.current = true
        void stop()
      }
    }
    const blur = (): void => {
      clearTimeout(holdTimer.current)
      holdTimer.current = undefined
      if (held.current) {
        held.current = false
        void stop()
      }
    }
    window.addEventListener('keydown', down, true)
    window.addEventListener('keyup', up, true)
    window.addEventListener('blur', blur)
    return () => {
      window.removeEventListener('keydown', down, true)
      window.removeEventListener('keyup', up, true)
      window.removeEventListener('blur', blur)
    }
  })

  useEffect(() => {
    if (!msg) return
    const t = setTimeout(() => setMsg(''), 8000)
    return () => clearTimeout(t)
  }, [msg])

  const hint = isMac ? '⌃⌥' : 'Ctrl+Alt'
  const label = phase === 'rec' ? 'ouvindo' : phase === 'busy' ? 'transcrevendo…' : 'voz'
  return (
    <div className="pop-anchor">
      <button
        className={`ico voice ${phase}`}
        title={
          info && !info.ok
            ? info.reason
            : `Falar com o terminal: segure ${hint} e fale (o texto aparece no campo enquanto você fala); com Shift junto, envia ao soltar. Ou clique para gravar e clique de novo para parar.`
        }
        onClick={() => {
          held.current = false
          if (phase === 'rec') void stop()
          else start()
        }}
        disabled={phase === 'busy'}
      >
        <span className="mic" style={phase === 'rec' ? { opacity: 0.45 + level * 0.55 } : undefined}>
          ●
        </span>{' '}
        {label}
      </button>
      <button className={`ico lang ${menu ? 'on' : ''}`} title="Idioma do ditado" onClick={() => setMenu(m => !m)} disabled={phase !== 'idle'}>
        {LANGS.find(l => l.id === lang)?.short}
      </button>
      {menu && phase === 'idle' && (
        <div className="popover voice-menu" onMouseLeave={() => setMenu(false)}>
          <div className="pop-title">
            <span>idioma do ditado</span>
          </div>
          {LANGS.map(l => (
            <button
              key={l.id}
              className={`toggle ${l.id === lang ? 'on' : ''}`}
              onClick={() => {
                localStorage.setItem(LANG_KEY, l.id)
                setLang(l.id)
                setMenu(false)
              }}
            >
              {l.label}
            </button>
          ))}
          <span className="muted">
            modelo: {info?.model ?? '—'}. Para mais precisão, ponha um modelo maior (ex.: ggml-medium-q5_0.bin) em ~/.sclaude/models: o maior até 1 GB é usado.
          </span>
        </div>
      )}
      {phase !== 'idle' && (
        <div className="popover live">
          <span className="muted">{phase === 'rec' ? (held.current ? `solte ${hint} para terminar · Shift envia` : 'clique em ouvindo para terminar') : 'fechando o último trecho…'}</span>
          <span className={partial ? '' : 'muted'}>{partial || (phase === 'rec' ? 'fale…' : '')}</span>
        </div>
      )}
      {msg && phase === 'idle' && (
        <div className="popover note" onClick={() => setMsg('')}>
          {msg}
        </div>
      )}
    </div>
  )
}
