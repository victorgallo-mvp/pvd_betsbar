import { useEffect } from 'react'
import { useNavigate } from 'react-router-dom'
import { Bell, X, Check, ThumbsDown } from 'lucide-react'
import { useAlerts } from '../stores/useAlerts'
import { useSale } from '../stores/useSale'
import { useAuth } from '../stores/useAuth'
import { useFeatures } from '../lib/features'
import { track } from '../lib/diag'

// Faixa no topo com o alerta mais recente para este garçom ("mesa só na bebida há 30 min").
// Admin/operador vê todos; garçom vê os dele e os sem dono.
export function AlertBanner() {
  const features = useFeatures()
  const { alerts, fetchPending, respond } = useAlerts()
  const operator = useSale((s) => s.saleOperator)
  const user = useAuth((s) => s.user)
  const navigate = useNavigate()
  const operatorId = operator?.id ?? user?.id ?? null
  const isManager = user?.role === 'admin' || user?.role === 'operator'

  useEffect(() => {
    if (!features.crm || !user) return
    fetchPending(isManager ? null : operatorId)
    const onVisible = () => { if (document.visibilityState === 'visible') fetchPending(isManager ? null : operatorId) }
    document.addEventListener('visibilitychange', onVisible)
    return () => document.removeEventListener('visibilitychange', onVisible)
  }, [features.crm, user, operatorId, isManager, fetchPending])

  if (!features.crm || !user) return null
  const mine = alerts.filter((a) => isManager || !a.operatorId || a.operatorId === operatorId)
  const a = mine[0]
  if (!a) return null

  const act = (status: 'offered' | 'declined' | 'dismissed') => {
    track('alert_response', { alertId: a.id, status, tableNumber: a.tableNumber })
    respond(a.id, status, operatorId)
  }

  return (
    <div className="shrink-0 bg-amber-500 text-black px-3 py-2 flex items-center gap-2 shadow-lg z-40">
      <Bell size={18} className="shrink-0 animate-pulse" />
      <button onClick={() => navigate(`/comanda/${a.saleId}`)} className="flex-1 text-left text-sm font-semibold leading-tight touch-btn">
        {a.message}
        {mine.length > 1 && <span className="ml-2 text-xs font-normal opacity-70">+{mine.length - 1}</span>}
      </button>
      <button onClick={() => act('offered')} title="Ofereci" className="w-9 h-9 rounded-xl bg-emerald-700 text-white flex items-center justify-center touch-btn"><Check size={16} /></button>
      <button onClick={() => act('declined')} title="Não quis" className="w-9 h-9 rounded-xl bg-slate-800 text-white flex items-center justify-center touch-btn"><ThumbsDown size={16} /></button>
      <button onClick={() => act('dismissed')} title="Fechar" className="w-9 h-9 rounded-xl bg-amber-600 text-black flex items-center justify-center touch-btn"><X size={16} /></button>
    </div>
  )
}
