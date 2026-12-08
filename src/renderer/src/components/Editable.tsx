import { useEffect, useRef, useState } from 'react'

/** Texto que vira campo com duplo clique: Enter salva, Esc desiste, vazio mantém o nome. */
export function Editable(props: { value: string; onSave: (v: string) => void; className?: string }) {
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(props.value)
  const input = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (!editing) return
    input.current?.focus()
    input.current?.select()
  }, [editing])

  if (!editing)
    return (
      <span
        className={props.className}
        title="Duplo clique para renomear"
        onDoubleClick={e => {
          e.stopPropagation()
          setDraft(props.value)
          setEditing(true)
        }}
      >
        {props.value}
      </span>
    )

  const done = (save: boolean): void => {
    setEditing(false)
    const v = draft.trim()
    if (save && v && v !== props.value) props.onSave(v)
  }
  return (
    <input
      ref={input}
      className={`rename ${props.className ?? ''}`}
      value={draft}
      onChange={e => setDraft(e.target.value)}
      onClick={e => e.stopPropagation()}
      onMouseDown={e => e.stopPropagation()}
      onBlur={() => done(true)}
      onKeyDown={e => {
        e.stopPropagation()
        if (e.key === 'Enter') done(true)
        else if (e.key === 'Escape') done(false)
      }}
    />
  )
}
