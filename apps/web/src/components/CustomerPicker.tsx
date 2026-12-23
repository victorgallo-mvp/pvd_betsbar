import { useEffect, useState } from 'react'
import { Phone, UserPlus, X, Check } from 'lucide-react'
import type { CustomerDTO } from '@pdv/shared'
import { api } from '../lib/api'
import { track } from '../lib/diag'

// Campo de nome com busca no cadastro (CRM, Bets). Serve para a pessoa da mesa e para
// o nome da ficha. Tocar numa sugestão vincula; "Cadastrar" pede só o telefone.
export function CustomerPicker({ value, onChange, linked, onLink, placeholder, autoFocus, onEnter, compact }: {
  value: string
  onChange: (name: string) => void
  linked: CustomerDTO | null
  onLink: (c: CustomerDTO | null, welcomeCode?: string | null) => void
  placeholder?: string
  autoFocus?: boolean
  onEnter?: () => void
  compact?: boolean
}) {
  const [suggestions, setSuggestions] = useState<CustomerDTO[]>([])
  const [reg, setReg] = useState(false)
  const [phone, setPhone] = useState('')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    const q = value.trim()
    if (linked || q.length < 2) { setSuggestions([]); return }
    const t = setTimeout(() => api.get<CustomerDTO[]>(`/customers?q=${encodeURIComponent(q)}&limit=4`).then(setSuggestions).catch(() => setSuggestions([])), 250)
    return () => clearTimeout(t)
  }, [value, linked])

  const pick = (c: CustomerDTO) => { onChange(c.nickname || c.name.split(' ')[0] || c.name); onLink(c); setSuggestions([]); track('crm_pick_customer', { customerId: c.id }) }
  const register = async () => {
    setErr(''); setBusy(true)
    try {
      const c = await api.post<CustomerDTO & { welcome?: { coupon: { code: string } } | null }>('/customers', { name: value.trim(), phone, consentPromo: true })
      onLink(c, c.welcome?.coupon?.code ?? null); setReg(false); setPhone('')
      track('crm_quick_register', { customerId: c.id, welcome: !!c.welcome })
    } catch (e) { setErr((e as Error).message) } finally { setBusy(false) }
  }

  return (
    <div className="flex flex-col gap-2">
      <div className={`flex items-center gap-2 bg-slate-700 rounded-xl px-3 ${compact ? 'py-2' : 'py-2.5'} border ${linked ? 'border-sky-500' : 'border-slate-600'} focus-within:border-emerald-500`}>
        {linked ? <Check size={16} className="text-sky-400 shrink-0" /> : <UserPlus size={16} className="text-slate-400 shrink-0" />}
        <input type="text" value={value} maxLength={40} autoFocus={autoFocus}
          onChange={(e) => { onChange(e.target.value); if (linked) onLink(null) }}
          onKeyDown={(e) => { if (e.key === 'Enter') onEnter?.() }}
          placeholder={placeholder ?? 'Nome'} className="flex-1 bg-transparent text-slate-100 placeholder-slate-500 text-sm outline-none" />
        {linked && <button onClick={() => onLink(null)} className="text-sky-400 touch-btn"><X size={14} /></button>}
      </div>
      {linked && <div className="text-xs text-sky-300 px-1 -mt-1">Cadastrado: {linked.name} · {linked.visits} visita{linked.visits === 1 ? '' : 's'}{linked.daysSinceLast != null && `, última há ${linked.daysSinceLast}d`}</div>}
      {!linked && suggestions.length > 0 && (
        <div className="flex flex-col gap-1 -mt-1">
          {suggestions.map((c) => (
            <button key={c.id} onClick={() => pick(c)} className="flex items-center gap-2 px-3 py-2 rounded-xl bg-sky-900/40 border border-sky-800 text-left touch-btn">
              <span className="text-sm text-sky-100 font-medium flex-1 truncate">{c.name}{c.nickname && <span className="text-sky-400 font-normal"> · {c.nickname}</span>}</span>
              <span className="text-[10px] text-sky-300">{c.visits} visita{c.visits === 1 ? '' : 's'} · …{c.phoneFormatted.slice(-4)}</span>
            </button>
          ))}
        </div>
      )}
      {!linked && value.trim().length >= 2 && (reg ? (
        <div className="flex flex-col gap-2 -mt-1 bg-slate-700/50 rounded-xl p-2.5 border border-slate-600">
          <div className="text-xs text-slate-400">Cadastrar <span className="text-slate-200 font-medium">{value.trim()}</span></div>
          <div className="flex items-center gap-2">
            <Phone size={14} className="text-slate-400" />
            <input type="tel" inputMode="tel" value={phone} onChange={(e) => setPhone(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && register()} placeholder="WhatsApp com DDD" autoFocus
              className="flex-1 bg-slate-800 rounded-lg px-2 py-1.5 text-slate-100 text-sm outline-none border border-slate-600 focus:border-emerald-500" />
            <button onClick={register} disabled={busy || phone.replace(/\D/g, '').length < 10} className="px-3 py-1.5 rounded-lg bg-emerald-700 text-white text-xs font-bold touch-btn disabled:opacity-40">OK</button>
            <button onClick={() => setReg(false)} className="text-slate-400 touch-btn"><X size={14} /></button>
          </div>
          {err && <div className="text-rose-400 text-xs">{err}</div>}
        </div>
      ) : (
        <button onClick={() => { setReg(true); setErr('') }} className="-mt-1 self-start text-xs text-sky-400 flex items-center gap-1 touch-btn"><UserPlus size={12} /> Cadastrar este cliente</button>
      ))}
    </div>
  )
}
