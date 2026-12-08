import { useEffect, useState } from 'react'
import type { NetState } from '../../../shared/types'

/**
 * Ponto "online"/"offline" na barra de título. O main verifica a API a cada ~20 s; o evento
 * `offline` do sistema vale na hora e o `online` pede uma verificação (o ping decide).
 */
export function NetDot() {
  const [net, setNet] = useState<NetState | null>(null)

  useEffect(() => {
    void window.sc.net().then(s => s && setNet(s))
    const off = window.sc.onNet(setNet)
    const down = (): void => window.sc.netOffline()
    const up = (): void => window.sc.netCheck()
    window.addEventListener('offline', down)
    window.addEventListener('online', up)
    return () => {
      off()
      window.removeEventListener('offline', down)
      window.removeEventListener('online', up)
    }
  }, [])

  if (!net) return null
  const at = new Date(net.at).toLocaleTimeString()
  return (
    <span className={`net ${net.online ? 'on' : 'off'}`} title={`${net.online ? 'online: a API do Claude responde' : 'offline: sem resposta da API do Claude; a fila dos terminais espera'} · última verificação ${at}`}>
      <span className="dot" />
      {net.online ? 'online' : 'offline'}
    </span>
  )
}
