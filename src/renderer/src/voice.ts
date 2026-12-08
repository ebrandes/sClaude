/**
 * Ditado ao vivo: grava o microfone em 16 kHz mono (o formato do whisper.cpp) e corta a fala
 * nas pausas. Enquanto você fala, o trecho aberto é transcrito sem parar, rápido (`onPartial`);
 * ao pausar, o trecho fecha e sai o texto definitivo, mais preciso (`onFinal`), em ordem.
 * `onFinal(null)`: a transcrição falhou, fica valendo a última prévia.
 */
export interface LiveOptions {
  transcribe: (wavBase64: string, final: boolean) => Promise<string>
  onFinal: (text: string | null) => void
  onPartial: (text: string) => void
  onLevel?: (level: number) => void
  onError: (msg: string) => void
}

export interface Live {
  /** Fecha o último trecho e espera todas as transcrições. */
  stop: () => Promise<void>
  cancel: () => void
}

const RATE = 16000
/** Pausa que fecha um trecho. */
const PAUSE_MS = 1000
/** Fala mínima para valer a pena transcrever. */
const MIN_SPEECH_MS = 350
/** Trecho longo demais sem pausa: fecha mesmo assim, para não atrasar. */
const MAX_SEGMENT_MS = 20_000
/** Intervalo mínimo entre prévias do trecho aberto (cada uma só sai quando a anterior volta). */
const PARTIAL_MS = 500
/** Silêncio guardado antes da fala, para não cortar a primeira sílaba. */
const PREROLL_CHUNKS = 2

/** O que o whisper inventa no silêncio ou no ruído. */
const HALLUCINATIONS = /^(obrigad[oa]\.?|tchau\.?|legendas? (pela|por) .*|thank you\.?|you\.?|\.+|…)$/i

export async function live(opts: LiveOptions): Promise<Live> {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: false } })
  const ctx = new AudioContext({ sampleRate: RATE })
  const src = ctx.createMediaStreamSource(stream)
  // ScriptProcessor é antigo, mas dispensa um arquivo de worklet e basta para voz
  const node = ctx.createScriptProcessor(2048, 1, 1)
  const chunkMs = (2048 / ctx.sampleRate) * 1000

  let segment: Float32Array[] = []
  let preroll: Float32Array[] = []
  let speechMs = 0
  let silenceMs = 0
  let segMs = 0
  let noise = 0.004
  let segId = 0
  let partialBusy = false
  /** Trechos fechados ainda transcrevendo: a prévia espera, para não disputar CPU com eles. */
  let finalsPending = 0
  let lastPartial = 0
  let queue: Promise<void> = Promise.resolve()
  let closed = false

  const clean = (t: string): string => {
    const s = t.trim()
    return HALLUCINATIONS.test(s) ? '' : s
  }

  const commit = (): void => {
    const chunks = segment
    const enough = speechMs >= MIN_SPEECH_MS
    segment = []
    speechMs = 0
    silenceMs = 0
    segMs = 0
    segId++
    opts.onPartial('')
    if (!enough) return
    const wav = wavBase64(chunks, ctx.sampleRate)
    finalsPending++
    queue = queue.then(async () => {
      try {
        opts.onFinal(clean(await opts.transcribe(wav, true)))
      } catch (err) {
        opts.onFinal(null)
        opts.onError(String(err).replace(/^Error:.*?Error:\s*/, ''))
      } finally {
        finalsPending--
      }
    })
  }

  const partial = (): void => {
    if (partialBusy || finalsPending > 0 || speechMs < MIN_SPEECH_MS) return
    partialBusy = true
    lastPartial = Date.now()
    const id = segId
    const wav = wavBase64(segment, ctx.sampleRate)
    void opts
      .transcribe(wav, false)
      .then(t => {
        if (id === segId && !closed) opts.onPartial(clean(t))
      })
      .catch(() => undefined)
      .finally(() => {
        partialBusy = false
      })
  }

  node.onaudioprocess = e => {
    if (closed) return
    const data = new Float32Array(e.inputBuffer.getChannelData(0))
    let sum = 0
    for (let i = 0; i < data.length; i++) sum += data[i]! * data[i]!
    const rms = Math.sqrt(sum / data.length)
    const loud = rms > Math.max(0.012, noise * 3)
    // ruído de fundo: acompanha rápido no silêncio e bem devagar na fala, para um ambiente
    // que ficou mais barulhento não virar "fala" para sempre (e nunca fechar o trecho)
    noise = loud ? noise * 0.998 + rms * 0.002 : noise * 0.95 + rms * 0.05
    opts.onLevel?.(Math.min(1, rms * 12))

    if (segment.length === 0 && !loud) {
      preroll.push(data)
      if (preroll.length > PREROLL_CHUNKS) preroll.shift()
      return
    }
    if (segment.length === 0) {
      segment = preroll
      preroll = []
    }
    segment.push(data)
    segMs += chunkMs
    if (loud) {
      speechMs += chunkMs
      silenceMs = 0
    } else silenceMs += chunkMs

    if ((silenceMs >= PAUSE_MS && speechMs > 0) || segMs >= MAX_SEGMENT_MS) commit()
    else if (Date.now() - lastPartial >= PARTIAL_MS) partial()
  }
  src.connect(node)
  node.connect(ctx.destination)

  const close = (): void => {
    closed = true
    node.disconnect()
    src.disconnect()
    stream.getTracks().forEach(t => t.stop())
    void ctx.close()
  }
  return {
    cancel: () => {
      close()
      opts.onPartial('')
    },
    stop: async () => {
      // o último trecho ainda aberto entra antes de fechar
      if (segment.length) commit()
      close()
      await queue
    }
  }
}

function wavBase64(chunks: Float32Array[], rate: number): string {
  const n = chunks.reduce((s, c) => s + c.length, 0)
  const buf = new ArrayBuffer(44 + n * 2)
  const v = new DataView(buf)
  const str = (o: number, s: string): void => {
    for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i))
  }
  str(0, 'RIFF')
  v.setUint32(4, 36 + n * 2, true)
  str(8, 'WAVE')
  str(12, 'fmt ')
  v.setUint32(16, 16, true)
  v.setUint16(20, 1, true) // PCM
  v.setUint16(22, 1, true) // mono
  v.setUint32(24, rate, true)
  v.setUint32(28, rate * 2, true)
  v.setUint16(32, 2, true)
  v.setUint16(34, 16, true)
  str(36, 'data')
  v.setUint32(40, n * 2, true)
  let o = 44
  for (const c of chunks)
    for (let i = 0; i < c.length; i++, o += 2) {
      const s = Math.max(-1, Math.min(1, c[i]!))
      v.setInt16(o, s < 0 ? s * 0x8000 : s * 0x7fff, true)
    }
  const bytes = new Uint8Array(buf)
  let bin = ''
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(bin)
}
