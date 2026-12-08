import { useEffect, useRef, useState } from 'react'
import type { Prefs, VoiceInfo, VoiceLang } from '../../../shared/types'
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

/**
 * Idioma que versões antigas guardavam no localStorage: só é lido para levar para prefs.voiceLang.
 * A chave não é apagada (o localStorage é o mesmo de outra cópia do app aberta).
 */
export function legacyVoiceLang(): VoiceLang | undefined {
  const v = localStorage.getItem('sclaude.voiceLang')
  return LANGS.some(l => l.id === v) ? (v as VoiceLang) : undefined
}

/** Um microfone só: o ditado do app e o de qualquer app não gravam ao mesmo tempo. */
const mic = { busy: false }
/** O atalho global chega aqui sem o Espaço (o sistema fica com ele): cancela o segurar Ctrl+Alt em andamento. */
const GLOBAL_EVENT = 'sclaude:dictate'
/** O mesmo atalho registrado no main (dictate.ts). */
const ANYWHERE_KEY = isMac ? '⌃⌥⇧Espaço' : 'Ctrl+Alt+Shift+Espaço'

const keyHint = (k: Prefs['voiceKey']): string => (k === 'ctrl+win' ? (isMac ? '⌃⌘' : 'Ctrl+Win') : isMac ? '⌃⌥' : 'Ctrl+Alt')

/**
 * Falar com o terminal. Segure Ctrl+Alt (ou Ctrl+Win, nas opções; ⌃⌥ / ⌃⌘ no Mac) e fale: o texto
 * vai aparecendo no campo do terminal enquanto você fala (a prévia é corrigida no lugar) e, a cada
 * pausa, a frase é trocada pela versão definitiva, mais precisa. Ao soltar, a mensagem é enviada se
 * "Enter depois de transcrever" estiver ligado; Shift junto inverte. Clique no botão para gravar sem segurar.
 */
export function VoiceButton({ termId, prefs, onPrefs }: { termId: string | null; prefs: Prefs | undefined; onPrefs: (p: Partial<Prefs>) => void }) {
  const [phase, setPhase] = useState<Phase>('idle')
  const [info, setInfo] = useState<VoiceInfo | null>(null)
  const [msg, setMsg] = useState('')
  const [partial, setPartial] = useState('')
  const [level, setLevel] = useState(0)
  const [menu, setMenu] = useState(false)
  const lang = prefs?.voiceLang ?? 'pt'
  const winKey = prefs?.voiceKey === 'ctrl+win'
  const enter = !!prefs?.voiceEnter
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
  /** Shift apertado durante o segurar: inverte o "Enter depois de transcrever". */
  const shift = useRef(false)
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
    if (mic.busy) {
      setMsg('o ditado em qualquer app está gravando')
      return
    }
    mic.busy = true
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
      mic.busy = false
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

  const stop = async (send: boolean): Promise<void> => {
    const p = rec.current
    if (phaseRef.current !== 'rec' || !p) return
    rec.current = null
    phaseRef.current = 'busy'
    setPhase('busy')
    try {
      const r = await p
      await r.stop()
      if (send && target.current) window.sc.write(target.current, '\r')
    } catch {
      /* o erro já apareceu */
    } finally {
      mic.busy = false
      setPartial('')
      setLevel(0)
      phaseRef.current = 'idle'
      setPhase('idle')
    }
  }

  /** Atalho virou outra coisa (Ctrl+Alt+X, ou o atalho global): descarta o ditado em andamento. */
  const cancelHold = (): void => {
    clearTimeout(holdTimer.current)
    holdTimer.current = undefined
    if (held.current && phaseRef.current === 'rec') {
      held.current = false
      void rec.current?.then(r => r.cancel())
      rec.current = null
      retype('')
      mic.busy = false
      phaseRef.current = 'idle'
      setPhase('idle')
      setPartial('')
    }
  }

  // segurar o atalho grava; soltar transcreve o resto; Enter conforme a opção (Shift inverte)
  useEffect(() => {
    const combo = (e: KeyboardEvent): boolean =>
      winKey
        ? e.ctrlKey && e.metaKey && !e.altKey
        : // AltGr (teclado ABNT2) chega como Ctrl+Alt: não é o atalho
          (isMac ? e.ctrlKey && e.altKey : e.ctrlKey && e.altKey && !e.getModifierState('AltGraph')) && !e.metaKey
    const isMod = (k: string): boolean => k === 'Control' || k === 'Shift' || k === (winKey ? 'Meta' : 'Alt')
    const down = (e: KeyboardEvent): void => {
      if (!isMod(e.key)) {
        // outra tecla: era um atalho (Ctrl+Alt+X), não ditado
        cancelHold()
        return
      }
      if (e.shiftKey && held.current) shift.current = true
      if (!combo(e) || e.repeat || phaseRef.current !== 'idle' || holdTimer.current) return
      holdTimer.current = window.setTimeout(() => {
        holdTimer.current = undefined
        held.current = true
        shift.current = false
        start()
      }, HOLD_MS)
    }
    const up = (e: KeyboardEvent): void => {
      if (e.key !== 'Control' && e.key !== (winKey ? 'Meta' : 'Alt')) return
      clearTimeout(holdTimer.current)
      holdTimer.current = undefined
      if (held.current && phaseRef.current === 'rec') {
        held.current = false
        void stop(enter !== (shift.current || e.shiftKey))
      }
    }
    const blur = (): void => {
      clearTimeout(holdTimer.current)
      holdTimer.current = undefined
      if (held.current) {
        held.current = false
        void stop(false)
      }
    }
    window.addEventListener('keydown', down, true)
    window.addEventListener('keyup', up, true)
    window.addEventListener('blur', blur)
    window.addEventListener(GLOBAL_EVENT, cancelHold)
    return () => {
      window.removeEventListener('keydown', down, true)
      window.removeEventListener('keyup', up, true)
      window.removeEventListener('blur', blur)
      window.removeEventListener(GLOBAL_EVENT, cancelHold)
    }
  })

  useEffect(() => {
    if (!msg) return
    const t = setTimeout(() => setMsg(''), 8000)
    return () => clearTimeout(t)
  }, [msg])

  const hint = keyHint(prefs?.voiceKey)
  const label = phase === 'rec' ? 'ouvindo' : phase === 'busy' ? 'transcrevendo…' : 'voz'
  return (
    <div className="pop-anchor">
      <button
        className={`ico voice ${phase}`}
        title={
          info && !info.ok
            ? info.reason
            : `Falar com o terminal: segure ${hint} e fale (o texto aparece no campo enquanto você fala); ${enter ? 'ao soltar envia (com Shift, não envia)' : 'com Shift junto, envia ao soltar'}. Ou clique para gravar e clique de novo para parar.`
        }
        onClick={e => {
          held.current = false
          if (phase === 'rec') void stop(enter !== e.shiftKey)
          else start()
        }}
        disabled={phase === 'busy'}
      >
        <span className="mic" style={phase === 'rec' ? { opacity: 0.45 + level * 0.55 } : undefined}>
          ●
        </span>{' '}
        {label}
      </button>
      <button className={`ico lang ${menu ? 'on' : ''}`} title="Idioma e opções do ditado" onClick={() => setMenu(m => !m)} disabled={phase !== 'idle'}>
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
                onPrefs({ voiceLang: l.id })
                setMenu(false)
              }}
            >
              {l.label}
            </button>
          ))}
          <div className="pop-title">
            <span>segurar para falar</span>
          </div>
          {(['ctrl+alt', 'ctrl+win'] as const).map(k => (
            <button key={k} className={`toggle ${(prefs?.voiceKey ?? 'ctrl+alt') === k ? 'on' : ''}`} onClick={() => onPrefs({ voiceKey: k })}>
              {keyHint(k)}
            </button>
          ))}
          <button className={`toggle ${enter ? 'on' : ''}`} title="Ao soltar o atalho, envia a mensagem (Shift ao soltar inverte)" onClick={() => onPrefs({ voiceEnter: !enter })}>
            Enter depois de transcrever: {enter ? 'ligado' : 'desligado'}
          </button>
          <button
            className={`toggle ${prefs?.dictateAnywhere ? 'on' : ''}`}
            title={`Também no ícone da bandeja. ${ANYWHERE_KEY} começa a gravar em qualquer app; de novo, para e cola o texto onde estiver o cursor.`}
            onClick={() => onPrefs({ dictateAnywhere: !prefs?.dictateAnywhere })}
          >
            Ditado em qualquer app ({ANYWHERE_KEY}): {prefs?.dictateAnywhere ? 'ligado' : 'desligado'}
          </button>
          <span className="muted">
            modelo: {info?.model ?? '—'}. Para mais precisão, ponha um modelo maior (ex.: ggml-medium-q5_0.bin) em ~/.sclaude/models: o maior até 1 GB é usado.
          </span>
        </div>
      )}
      {phase !== 'idle' && (
        <div className="popover live">
          <span className="muted">{phase === 'rec' ? (held.current ? `solte ${hint} para terminar · Shift ${enter ? 'não envia' : 'envia'}` : 'clique em ouvindo para terminar') : 'fechando o último trecho…'}</span>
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

/**
 * Ditado em qualquer app (ligado na bandeja): o atalho global começa e para a gravação; o texto
 * definitivo de cada trecho é juntado e, ao parar, o main cola no app em foco. Sem prévia (não há
 * terminal para escrever); o estado aparece no ícone da bandeja. Fica montado sempre, com ou sem pasta.
 */
export function DictateAnywhere({ lang }: { lang: VoiceLang }) {
  const langRef = useRef(lang)
  langRef.current = lang
  useEffect(() => {
    let phase: Phase = 'idle'
    let rec: Promise<Live> | null = null
    let parts: string[] = []
    let lastPartial = ''
    let err = ''
    const set = (p: Phase, e?: string): void => {
      phase = p
      window.sc.dictateState(p, e)
    }
    return window.sc.onDictate(() => {
      window.dispatchEvent(new Event(GLOBAL_EVENT))
      if (phase === 'busy') return
      if (phase === 'idle') {
        if (mic.busy) return set('idle', 'o ditado do app está gravando')
        mic.busy = true
        parts = []
        lastPartial = ''
        err = ''
        set('rec')
        const p = live({
          transcribe: (wav, final) => window.sc.transcribe(wav, { lang: langRef.current, final }),
          // null: a transcrição falhou, vale a última prévia
          onFinal: text => {
            const t = text === null ? lastPartial : text
            if (t) parts.push(t)
            lastPartial = ''
          },
          onPartial: text => {
            if (text) lastPartial = text
          },
          onError: m => {
            err = m
          }
        })
        rec = p
        p.catch(e => {
          rec = null
          mic.busy = false
          set('idle', `sem microfone: ${String(e).replace(/^\w*Error:\s*/, '')}`)
        })
        return
      }
      const p = rec
      rec = null
      if (!p) return
      set('busy')
      void (async () => {
        try {
          const r = await p
          await r.stop()
          const text = parts.join(' ').trim()
          const pasted = text ? await window.sc.dictatePaste(text) : false
          set('idle', !text ? err || 'nada para colar (não ouvi fala)' : pasted ? err : 'não consegui colar (Ctrl+V simulado falhou)')
        } catch {
          set('idle', err)
        } finally {
          mic.busy = false
        }
      })()
    })
  }, [])
  return null
}
