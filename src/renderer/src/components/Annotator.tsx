import { useEffect, useRef, useState } from 'react'

type Tool = 'seta' | 'caixa' | 'texto' | 'caneta'
type Shape =
  | { kind: 'seta' | 'caixa'; color: string; x1: number; y1: number; x2: number; y2: number }
  | { kind: 'caneta'; color: string; pts: [number, number][] }
  | { kind: 'texto'; color: string; x: number; y: number; text: string }

const COLORS = ['#ff3b5c', '#ffd23f', '#22d3ee', '#4ade80', '#ffffff']
const KEYS: Record<string, Tool> = { a: 'seta', s: 'seta', b: 'caixa', c: 'caixa', t: 'texto', p: 'caneta' }

/** Anota a imagem colada (setas, caixas, texto, caneta) e devolve um PNG. */
export function Annotator(props: { src: string; onSend: (png: string, note: string) => void; onCancel: () => void }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const img = useRef<HTMLImageElement | null>(null)
  const [tool, setTool] = useState<Tool>('caixa')
  const [color, setColor] = useState(COLORS[0]!)
  const [shapes, setShapes] = useState<Shape[]>([])
  const [draft, setDraft] = useState<Shape | null>(null)
  const [typing, setTyping] = useState<{ x: number; y: number; text: string } | null>(null)
  const [note, setNote] = useState('')
  const [ready, setReady] = useState(false)

  useEffect(() => {
    const i = new Image()
    i.onload = () => {
      img.current = i
      const c = canvas.current!
      c.width = i.naturalWidth
      c.height = i.naturalHeight
      setReady(true)
    }
    i.src = props.src
  }, [props.src])

  const scale = (): number => {
    const c = canvas.current!
    return c.width / c.getBoundingClientRect().width
  }
  const lw = (): number => Math.max(3, Math.round((canvas.current?.width ?? 1000) / 320))

  useEffect(() => {
    const c = canvas.current
    if (!c || !img.current) return
    const g = c.getContext('2d')!
    g.drawImage(img.current, 0, 0)
    const all = draft ? [...shapes, draft] : shapes
    const w = lw()
    for (const s of all) {
      g.strokeStyle = g.fillStyle = s.color
      g.lineWidth = w
      g.lineCap = g.lineJoin = 'round'
      if (s.kind === 'texto') {
        g.font = `600 ${w * 7}px system-ui, sans-serif`
        g.lineWidth = w * 1.2
        g.strokeStyle = 'rgba(0,0,0,.75)'
        g.strokeText(s.text, s.x, s.y)
        g.fillText(s.text, s.x, s.y)
      } else if (s.kind === 'caneta') {
        g.beginPath()
        s.pts.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)))
        g.stroke()
      } else if (s.kind === 'caixa') g.strokeRect(s.x1, s.y1, s.x2 - s.x1, s.y2 - s.y1)
      else {
        const a = Math.atan2(s.y2 - s.y1, s.x2 - s.x1)
        const h = w * 5
        g.beginPath()
        g.moveTo(s.x1, s.y1)
        g.lineTo(s.x2, s.y2)
        g.stroke()
        g.beginPath()
        g.moveTo(s.x2, s.y2)
        g.lineTo(s.x2 - h * Math.cos(a - 0.45), s.y2 - h * Math.sin(a - 0.45))
        g.lineTo(s.x2 - h * Math.cos(a + 0.45), s.y2 - h * Math.sin(a + 0.45))
        g.closePath()
        g.fill()
      }
    }
  }, [shapes, draft, ready])

  const pos = (e: React.PointerEvent): [number, number] => {
    const r = canvas.current!.getBoundingClientRect()
    const k = scale()
    return [(e.clientX - r.left) * k, (e.clientY - r.top) * k]
  }

  const down = (e: React.PointerEvent): void => {
    const [x, y] = pos(e)
    if (tool === 'texto') {
      // sem isso o clique devolve o foco ao fundo e o campo fecha na hora (onBlur)
      e.preventDefault()
      commitText()
      setTyping({ x, y, text: '' })
      return
    }
    ;(e.target as Element).setPointerCapture(e.pointerId)
    setDraft(tool === 'caneta' ? { kind: 'caneta', color, pts: [[x, y]] } : { kind: tool, color, x1: x, y1: y, x2: x, y2: y })
  }
  const move = (e: React.PointerEvent): void => {
    if (!draft) return
    const [x, y] = pos(e)
    setDraft(d => (!d ? d : d.kind === 'caneta' ? { ...d, pts: [...d.pts, [x, y]] } : d.kind === 'texto' ? d : { ...d, x2: x, y2: y }))
  }
  const up = (): void => {
    if (draft) setShapes(s => [...s, draft])
    setDraft(null)
  }
  const commitText = (): void => {
    if (typing?.text.trim()) setShapes(s => [...s, { kind: 'texto', color, x: typing.x, y: typing.y, text: typing.text }])
    setTyping(null)
  }

  const send = (): void => {
    commitText()
    // espera o redesenho com o texto confirmado
    requestAnimationFrame(() => requestAnimationFrame(() => props.onSend(canvas.current!.toDataURL('image/png'), note.trim())))
  }

  useEffect(() => {
    const k = (e: KeyboardEvent): void => {
      if (typing || (e.target as HTMLElement).tagName === 'INPUT') return
      if (e.key === 'Escape') props.onCancel()
      else if (e.key === 'Enter') send()
      else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') setShapes(s => s.slice(0, -1))
      else if (KEYS[e.key.toLowerCase()]) setTool(KEYS[e.key.toLowerCase()]!)
    }
    window.addEventListener('keydown', k)
    return () => window.removeEventListener('keydown', k)
  })

  const k = canvas.current ? 1 / scale() : 1
  return (
    <div className="overlay" onPointerDown={e => e.target === e.currentTarget && props.onCancel()}>
      <div className="annot">
        <div className="annot-bar">
          {(['seta', 'caixa', 'texto', 'caneta'] as Tool[]).map(t => (
            <button key={t} className={t === tool ? 'on' : ''} onClick={() => setTool(t)}>
              {t}
            </button>
          ))}
          <span className="sep" />
          {COLORS.map(c => (
            <button key={c} className={`swatch ${c === color ? 'on' : ''}`} style={{ background: c }} onClick={() => setColor(c)} aria-label={c} />
          ))}
          <span className="sep" />
          <button onClick={() => setShapes(s => s.slice(0, -1))} disabled={!shapes.length}>
            desfazer
          </button>
          <span className="grow" />
          <button onClick={props.onCancel}>cancelar</button>
          <button className="primary" onClick={send}>
            enviar ⏎
          </button>
        </div>
        <div className="annot-stage">
          <canvas ref={canvas} onPointerDown={down} onPointerMove={move} onPointerUp={up} className={`tool-${tool}`} />
          {typing && (
            <input
              ref={el => {
                if (el && document.activeElement !== el) setTimeout(() => el.focus(), 0)
              }}
              className="annot-text"
              style={{ left: (canvas.current?.offsetLeft ?? 0) + typing.x * k, top: (canvas.current?.offsetTop ?? 0) + typing.y * k - 18, color }}
              value={typing.text}
              onChange={e => setTyping({ ...typing, text: e.target.value })}
              onKeyDown={e => {
                if (e.key === 'Enter') commitText()
                if (e.key === 'Escape') setTyping(null)
              }}
              onBlur={commitText}
            />
          )}
        </div>
        <input className="annot-note" placeholder="mensagem junto com a imagem (opcional)" value={note} onChange={e => setNote(e.target.value)} onKeyDown={e => e.key === 'Enter' && send()} />
      </div>
    </div>
  )
}
