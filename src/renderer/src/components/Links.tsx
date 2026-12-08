import { useEffect, useRef, useState } from 'react'
import { linksOf, useLinkCount } from '../termhost'

/** Links que apareceram no terminal ativo: lista curta; clicar abre no navegador. */
export function LinksButton({ termId }: { termId: string | null }) {
  const n = useLinkCount(termId ?? undefined)
  const [open, setOpen] = useState(false)
  const [list, setList] = useState<string[]>([])
  const box = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const out = (e: PointerEvent): void => {
      if (box.current && !box.current.contains(e.target as Node)) setOpen(false)
    }
    const esc = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') setOpen(false)
    }
    window.addEventListener('pointerdown', out, true)
    window.addEventListener('keydown', esc, true)
    return () => {
      window.removeEventListener('pointerdown', out, true)
      window.removeEventListener('keydown', esc, true)
    }
  }, [open])

  if (!termId || (n === 0 && !open)) return null
  return (
    <div className="pop-anchor" ref={box}>
      <button
        className={`ico ${open ? 'on' : ''}`}
        title="Links que apareceram neste terminal"
        onClick={() => {
          // lista na hora de abrir (a contagem é recontada a cada 2 s)
          if (!open) setList(linksOf(termId))
          setOpen(o => !o)
        }}
      >
        links <span className="muted">{open ? list.length : n}</span>
      </button>
      {open && (
        <div className="popover links">
          <div className="pop-sec">
            <div className="pop-title">
              <span>links do terminal</span>
            </div>
          </div>
          <div className="act-list">
            {list.length === 0 && <div className="pop-empty muted">nenhum link na tela</div>}
            {list.map(u => (
              <div
                key={u}
                className="link-row"
                title={u}
                onClick={() => {
                  void window.sc.openUrl(u)
                  setOpen(false)
                }}
              >
                {u.replace(/^https?:\/\//, '')}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}
