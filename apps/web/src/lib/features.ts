import { useEffect, useState } from 'react'
import { api } from './api'

// Chaves de funcionalidade vindas de GET /config (features). Carregadas uma vez
// por sessão; enquanto não chegam, valem os padrões abaixo.
// crm = CRM, cupons, estoque e alertas (Bets); subTables = várias fichas no mesmo número
// paymentV2 = tela de pagamento em passos (Bets)
export interface Features { guests: boolean; counterTickets: boolean; crm: boolean; subTables: boolean; paymentV2: boolean }

const DEFAULTS: Features = { guests: false, counterTickets: false, crm: false, subTables: false, paymentV2: false }
let cached: Features | null = null
let pending: Promise<Features> | null = null

export function loadFeatures(): Promise<Features> {
  if (cached) return Promise.resolve(cached)
  if (!pending) {
    pending = api.get<{ features?: Partial<Features> }>('/config')
      .then((cfg) => { cached = { ...DEFAULTS, ...cfg.features }; return cached })
      .catch(() => { pending = null; return DEFAULTS })
  }
  return pending
}

export function invalidateFeatures() { cached = null; pending = null }

export function useFeatures(): Features {
  const [f, setF] = useState<Features>(cached ?? DEFAULTS)
  useEffect(() => { let alive = true; loadFeatures().then((v) => { if (alive) setF(v) }); return () => { alive = false } }, [])
  return f
}
