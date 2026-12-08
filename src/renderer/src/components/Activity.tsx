import { useEffect, useRef, useState } from 'react'
import type { ActivityItem } from '../../../shared/types'

const ICON: Record<ActivityItem['kind'], string> = { done: '✓', waiting: '●', error: '✕', status: '·' }
const LABEL: Record<ActivityItem['kind'], string> = { done: 'terminou', waiting: 'esperando você', error: 'erro', status: 'estado' }

function ago(ms: number): string {
  const m = Math.round((Date.now() - ms) / 60000)
  return m < 1 ? 'agora' : m < 60 ? `${m}min` : m < 1440 ? `${Math.round(m / 60)}h` : `${Math.round(m / 1440)}d`
}

/**
 * Atividade: cartões de "terminou", "esperando você" e "erro" de todos os terminais (sem toasts).
 * Clicar abre o terminal e marca como lido.
 */
export function ActivityButton({ onOpen }: { onOpen: (termId: string) => void }) {
  const [items, setItems] = useState<ActivityItem[]>([])
  const [open, setOpen] = useState(false)
  const [q, setQ] = useState('')
  const box = useRef<HTMLDivElement>(null)

  useEffect(() => {
    void window.sc.activity().then(setItems)
    return window.sc.onActivity(a => setItems(l => [a, ...l].slice(0, 300)))
  }, [])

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

  const unread = items.filter(i => !i.read).length
  const markRead = (ids?: string[]): void => {
    window.sc.activityRead(ids)
    setItems(l => l.map(i => (!ids || ids.includes(i.id) ? { ...i, read: true } : i)))
  }
  const needle = q.trim().toLowerCase()
  const shown = needle ? items.filter(i => `${i.title} ${i.detail ?? ''} ${LABEL[i.kind]}`.toLowerCase().includes(needle)) : items

  return (
    <div className="pop-anchor" ref={box}>
      <button className={`ico ${open ? 'on' : ''}`} title="Atividade dos terminais" onClick={() => setOpen(o => !o)}>
        atividade{unread > 0 && <span className="badge">{unread}</span>}
      </button>
      {open && (
        <div className="popover activity">
          <div className="pop-sec">
            <div className="pop-title">
              <span>atividade</span>
              <button className="toggle" disabled={unread === 0} onClick={() => markRead()}>
                ✓ todos
              </button>
            </div>
            <input placeholder="buscar…" value={q} onChange={e => setQ(e.target.value)} autoFocus />
          </div>
          <div className="act-list">
            {shown.length === 0 && <div className="pop-empty muted">{items.length ? 'nada encontrado' : 'nada ainda: os terminais avisam aqui quando terminam, esperam você ou dão erro'}</div>}
            {shown.map(i => (
              <div
                key={i.id}
                className={`act-card ${i.read ? '' : 'unread'}`}
                onClick={() => {
                  markRead([i.id])
                  onOpen(i.termId)
                  setOpen(false)
                }}
              >
                <span className={`act-ico act-${i.kind}`} title={LABEL[i.kind]}>
                  {ICON[i.kind]}
                </span>
                <span className="act-main">
                  <span className="act-title">{i.title}</span>
                  <span className="muted">
                    {LABEL[i.kind]}
                    {i.detail ? ` · ${i.detail}` : ''}
                  </span>
                </span>
                <span className="muted act-at">{ago(i.at)}</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}
