import { useState } from 'react'
import type { TermSpec, TermStatus } from '../../../shared/types'
import { resetTerm } from '../termhost'
import { accountLabel } from '../util'

/**
 * Remote Control do terminal ativo: a sessão aparece no app do Claude (celular) e no
 * claude.ai/code. Ligar ou desligar reabre o Claude continuando a mesma conversa, então
 * só vale com ele parado (não corta um turno no meio).
 */
export function RemoteButton({ spec, status, onChange }: { spec: TermSpec | undefined; status: TermStatus | undefined; onChange: (id: string, on: boolean) => void }) {
  const [busy, setBusy] = useState(false)
  if (spec?.agent !== 'claude') return null
  const on = !!spec.remote
  const working = status === 'working'
  // terminal antigo, sem o id da conversa: reabrir começaria outra
  const noSession = !spec.sessionId
  const title = noSession
    ? 'Remote Control: este terminal é antigo e não guarda o id da conversa. Abra um terminal novo do Claude para usar.'
    : working
      ? 'Remote Control: espere o Claude terminar o turno (ligar ou desligar reabre a conversa)'
      : on
      ? `Remote Control ligado: continue pelo app do Claude no celular ou em claude.ai/code, logado na conta ${accountLabel(spec.account)}. Clique para desligar.`
      : `Ligar o Remote Control: continue esta conversa pelo celular (app do Claude, conta ${accountLabel(spec.account)}). Reabre o Claude na mesma conversa; o PC não dorme e fechar a janela esconde na bandeja.`
  const toggle = (): void => {
    if (working || busy || noSession) return
    setBusy(true)
    onChange(spec.id, !on)
    resetTerm(spec.id)
    void window.sc
      .setRemote(spec.id, !on)
      .then(ok => {
        // terminal sem conversa guardada (antigo) ou já fechado: volta o botão como estava
        if (!ok) onChange(spec.id, on)
      })
      .finally(() => setBusy(false))
  }
  return (
    <button className={`ico ${on ? 'on' : ''}`} title={title} disabled={working || busy || noSession} onClick={toggle}>
      <span style={{ color: on ? 'var(--good)' : 'var(--muted)' }}>⌁</span> remote
    </button>
  )
}
