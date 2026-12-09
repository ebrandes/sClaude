import { useEffect, useRef, useState } from 'react'
import type { TermSpec, TermStatus } from '../../../shared/types'
import { attach, clearFind, findInTerm, focusTerm, refit, restartTerm, useProgress, writeInput } from '../termhost'
import { accountLabel, quotePath } from '../util'

const LABEL: Record<TermStatus, string> = { idle: 'pronto', working: 'trabalhando', waiting: 'esperando você', done: 'terminou', exited: 'encerrado' }

export function Dot({ s }: { s: TermStatus | undefined }) {
  return <span className={`dot dot-${s ?? 'idle'}`} title={LABEL[s ?? 'idle']} />
}

function badge(spec: TermSpec): string {
  if (spec.agent === 'opencode') return 'opencode'
  if (spec.agent === 'shell') return 'shell'
  return [accountLabel(spec.account), spec.model, spec.effort].filter(Boolean).join(' · ')
}

export function TermPane(props: {
  spec: TermSpec
  cwd: string
  restore: boolean
  status: TermStatus | undefined
  active: boolean
  visible: boolean
  /** Nas abas o cabeçalho some (o nome já está na aba). */
  bare?: boolean
  maximized: boolean
  onFocus: () => void
  onClose: () => void
  onToggleMax: () => void
  onImage: (dataUrl: string) => void
}) {
  const box = useRef<HTMLDivElement>(null)
  const [drag, setDrag] = useState(false)
  const [find, setFind] = useState<string | null>(null)
  const findRef = useRef<HTMLInputElement>(null)
  const { spec } = props
  const prog = useProgress(spec.id)

  useEffect(() => {
    if (!props.visible || !box.current) return
    attach(spec, props.cwd, box.current, props.restore)
    const ro = new ResizeObserver(() => refit(spec.id))
    ro.observe(box.current)
    return () => ro.disconnect()
    // o spec muda de conta na troca automática: o host continua o mesmo
  }, [props.visible, spec.id])

  useEffect(() => {
    if (props.active && props.visible) focusTerm(spec.id)
  }, [props.active, props.visible])

  // Ctrl+Shift+F no terminal: abre a barra de busca deste painel
  useEffect(() => {
    const on = (e: Event): void => {
      if ((e as CustomEvent<string>).detail !== spec.id) return
      setFind(f => f ?? '')
      setTimeout(() => findRef.current?.select(), 0)
    }
    window.addEventListener('sc-find', on)
    return () => window.removeEventListener('sc-find', on)
  }, [spec.id])

  const closeFind = (): void => {
    setFind(null)
    clearFind(spec.id)
    focusTerm(spec.id)
  }

  // Colar imagem: abre o anotador em vez de mandar o binário para o terminal
  useEffect(() => {
    const el = box.current
    if (!el) return
    const onPaste = (e: ClipboardEvent): void => {
      const item = [...(e.clipboardData?.items ?? [])].find(i => i.type.startsWith('image/'))
      // texto copiado de um app que também põe uma imagem junto (Word, planilha): cola o texto.
      // Só um link + imagem é "copiar imagem" do navegador: vale a imagem.
      const text = e.clipboardData?.getData('text/plain') ?? ''
      if (text && !(item && /^https?:\/\/\S+$/.test(text.trim()))) return
      const file = item?.getAsFile()
      if (!file) return
      e.preventDefault()
      e.stopPropagation()
      const r = new FileReader()
      r.onload = () => props.onImage(String(r.result))
      r.readAsDataURL(file)
    }
    el.addEventListener('paste', onPaste, true)
    return () => el.removeEventListener('paste', onPaste, true)
  }, [props.onImage])

  const onDrop = (e: React.DragEvent): void => {
    e.preventDefault()
    setDrag(false)
    const files = [...e.dataTransfer.files]
    const one = files[0]
    if (files.length === 1 && one && one.type.startsWith('image/')) {
      const r = new FileReader()
      r.onload = () => props.onImage(String(r.result))
      r.readAsDataURL(one)
      return
    }
    const paths = files.map(f => window.sc.pathOf(f)).filter(Boolean)
    if (paths.length) writeInput(spec.id, paths.map(p => (spec.agent === 'claude' ? `@${quotePath(p)}` : quotePath(p))).join(' ') + ' ')
  }

  return (
    <div
      className={`pane ${props.active ? 'active' : ''} ${drag ? 'drag' : ''} ${props.bare ? 'bare' : ''}`}
      style={{ display: props.visible ? undefined : 'none' }}
      onMouseDown={props.onFocus}
      onDragOver={e => {
        e.preventDefault()
        setDrag(true)
      }}
      onDragLeave={() => setDrag(false)}
      onDrop={onDrop}
    >
      {!props.bare && (
      <div className="pane-head" onDoubleClick={props.onToggleMax}>
        <Dot s={props.status} />
        <span className="pane-title">{spec.title}</span>
        <span className="pane-badge" title={spec.why?.join('\n')}>
          {badge(spec)}
        </span>
        {spec.remote && (
          <span className="rc" title="Remote Control ligado: continue pelo app do Claude no celular">
            ⌁ remote
          </span>
        )}
        <span className="grow" />
        <button title="Reiniciar" onClick={() => restartTerm(spec)}>
          ↻
        </button>
        <button title={props.maximized ? 'Voltar à grade' : 'Maximizar'} onClick={props.onToggleMax}>
          {props.maximized ? '▣' : '□'}
        </button>
        <button title="Fechar" onClick={props.onClose}>
          ×
        </button>
      </div>
      )}
      {find !== null && (
        <div className="find-bar" onMouseDown={e => e.stopPropagation()}>
          <input
            ref={findRef}
            autoFocus
            value={find}
            placeholder="buscar no terminal"
            onChange={e => {
              setFind(e.target.value)
              findInTerm(spec.id, e.target.value)
            }}
            onKeyDown={e => {
              if (e.key === 'Escape') closeFind()
              else if (e.key === 'Enter') findInTerm(spec.id, find, e.shiftKey ? -1 : 1)
            }}
          />
          <button title="Anterior (Shift+Enter)" onClick={() => findInTerm(spec.id, find, -1)}>
            ↑
          </button>
          <button title="Próxima (Enter)" onClick={() => findInTerm(spec.id, find, 1)}>
            ↓
          </button>
          <button title="Fechar (Esc)" onClick={closeFind}>
            ×
          </button>
        </div>
      )}
      <div className="pane-body" ref={box} />
      {prog && (
        <div className={`progress-strip ${prog.done ? 'done' : ''}`} title={prog.text}>
          <span className="progress-text">
            {prog.done ? '✓ ' : ''}
            {prog.text || 'concluído'}
          </span>
          {prog.pct !== undefined && !prog.done && (
            <>
              <span className="bar">
                <i style={{ width: `${prog.pct}%` }} />
              </span>
              <span className="muted">{Math.round(prog.pct)}%</span>
            </>
          )}
        </div>
      )}
    </div>
  )
}
