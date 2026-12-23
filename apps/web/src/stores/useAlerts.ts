import { create } from 'zustand'
import type { WaiterAlertDTO } from '@pdv/shared'
import { api } from '../lib/api'

// Alertas ao garçom (Bets): chegam pelo websocket e, como o celular dorme no bolso,
// também são buscados ao abrir o app e ao voltar para a tela.
interface AlertsState {
  alerts: WaiterAlertDTO[]
  receive: (a: WaiterAlertDTO) => void
  fetchPending: (operatorId?: string | null) => Promise<void>
  respond: (id: string, status: 'offered' | 'declined' | 'dismissed', operatorId?: string | null) => Promise<void>
  remove: (id: string) => void
}

export const useAlerts = create<AlertsState>((set, get) => ({
  alerts: [],
  receive: (a) => set((s) => ({ alerts: s.alerts.some((x) => x.id === a.id) ? s.alerts : [a, ...s.alerts] })),
  fetchPending: async (operatorId) => {
    try {
      const list = await api.get<WaiterAlertDTO[]>(`/alerts/pending${operatorId ? `?operatorId=${operatorId}` : ''}`)
      set({ alerts: list })
    } catch { /* sem a chave ligada a rota não existe: fica vazio */ }
  },
  respond: async (id, status, operatorId) => {
    get().remove(id)
    try { await api.patch(`/alerts/${id}`, { status, operatorId: operatorId ?? undefined }) } catch { /* já sumiu da tela; servidor registra na próxima */ }
  },
  remove: (id) => set((s) => ({ alerts: s.alerts.filter((a) => a.id !== id) })),
}))
