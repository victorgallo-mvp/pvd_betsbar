import { useEffect, useState, useCallback } from 'react'
import { Plus, AlertTriangle, PackagePlus, ClipboardCheck, History, Trash2 } from 'lucide-react'
import type { StockProductDTO, StockAlertDTO, StockMovementDTO, ProductDTO } from '@pdv/shared'
import { api } from '../lib/api'

const fmtDate = (iso: string | null) => (iso ? new Date(iso.length === 10 ? iso + 'T12:00:00Z' : iso).toLocaleDateString('pt-BR') : '—')
const inputCls = 'bg-slate-700 border border-slate-600 rounded-xl px-4 py-2.5 text-slate-100 placeholder-slate-500 text-sm focus:outline-none focus:border-emerald-500 user-select-text'
const Field = ({ label, children }: { label: string; children: React.ReactNode }) => (
  <div className="flex flex-col gap-1.5"><label className="text-xs text-slate-400 font-semibold uppercase tracking-wide">{label}</label>{children}</div>
)
function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  return (
    <div className="fixed inset-0 bg-black/70 flex items-center justify-center z-50 p-4">
      <div className="bg-slate-800 rounded-2xl w-full max-w-md border border-slate-700 shadow-2xl flex flex-col max-h-[90vh]">
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-700 shrink-0"><span className="font-bold text-slate-100">{title}</span><button onClick={onClose} className="text-slate-400 hover:text-slate-200 touch-btn text-xl leading-none">×</button></div>
        <div className="overflow-y-auto p-5 flex flex-col gap-4">{children}</div>
      </div>
    </div>
  )
}
const MOV_LABEL: Record<string, string> = { in: 'Entrada', sale: 'Venda', cancel: 'Estorno', adjust: 'Ajuste', loss: 'Perda' }

// Aba Estoque dentro do Cadastro (Bets): saldo, lotes com validade, ritmo de consumo e avisos.
export function EstoqueTab() {
  const [items, setItems] = useState<StockProductDTO[]>([])
  const [alerts, setAlerts] = useState<StockAlertDTO[]>([])
  const [all, setAll] = useState<ProductDTO[]>([])
  const [search, setSearch] = useState('')
  const [adding, setAdding] = useState(false)
  const [addId, setAddId] = useState('')
  const [lotFor, setLotFor] = useState<StockProductDTO | null>(null)
  const [lot, setLot] = useState({ qty: '', unitCost: '', expiresAt: '', note: '', updateCost: true })
  const [adjFor, setAdjFor] = useState<StockProductDTO | null>(null)
  const [adj, setAdj] = useState({ qty: '', note: '' })
  const [lossFor, setLossFor] = useState<{ p: StockProductDTO; lotId: string | null } | null>(null)
  const [loss, setLoss] = useState({ qty: '', note: '' })
  const [histFor, setHistFor] = useState<StockProductDTO | null>(null)
  const [hist, setHist] = useState<StockMovementDTO[]>([])
  const [err, setErr] = useState('')

  const load = useCallback(() => {
    api.get<StockProductDTO[]>('/stock/products').then(setItems).catch(() => setItems([]))
    api.get<StockAlertDTO[]>('/stock/alerts').then(setAlerts).catch(() => setAlerts([]))
  }, [])
  useEffect(() => { load(); api.get<ProductDTO[]>('/products').then((p) => setAll(p.sort((a, b) => a.name.localeCompare(b.name)))).catch(() => null) }, [load])

  const startTracking = async () => { if (!addId) return; await api.patch(`/stock/products/${addId}`, { trackStock: true }); setAdding(false); setAddId(''); load() }
  const stopTracking = async (p: StockProductDTO) => { await api.patch(`/stock/products/${p.id}`, { trackStock: false }); load() }
  const saveLot = async () => {
    if (!lotFor) return; setErr('')
    try {
      await api.post(`/stock/products/${lotFor.id}/lots`, { qty: Number(lot.qty), unitCost: lot.unitCost === '' ? null : Number(lot.unitCost), expiresAt: lot.expiresAt || null, note: lot.note || null, updateCost: lot.updateCost && lot.unitCost !== '' })
      setLotFor(null); load()
    } catch (e) { setErr((e as Error).message) }
  }
  const saveAdj = async () => { if (!adjFor) return; setErr(''); try { await api.post(`/stock/products/${adjFor.id}/adjust`, { qty: Number(adj.qty), note: adj.note || null }); setAdjFor(null); load() } catch (e) { setErr((e as Error).message) } }
  const saveLoss = async () => { if (!lossFor) return; setErr(''); try { await api.post(`/stock/products/${lossFor.p.id}/loss`, { qty: Number(loss.qty), note: loss.note || null, lotId: lossFor.lotId }); setLossFor(null); load() } catch (e) { setErr((e as Error).message) } }
  const openHist = async (p: StockProductDTO) => { setHistFor(p); setHist(await api.get<StockMovementDTO[]>(`/stock/products/${p.id}/movements`)) }
  const saveMin = async (p: StockProductDTO, v: string) => { await api.patch(`/stock/products/${p.id}`, { minStock: v === '' ? null : Number(v) }); load() }

  const filtered = items.filter((p) => p.name.toLowerCase().includes(search.toLowerCase()))
  const untracked = all.filter((p) => !items.some((i) => i.id === p.id))
  const sevCls = { high: 'bg-rose-900/50 border-rose-700 text-rose-200', medium: 'bg-amber-900/40 border-amber-700 text-amber-200', low: 'bg-slate-700/60 border-slate-600 text-slate-300' }

  return (
    <div className="flex flex-col h-full">
      <div className="flex gap-2 p-3 shrink-0">
        <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Buscar produto..." className="flex-1 bg-slate-800 border border-slate-700 rounded-xl px-4 py-2 text-slate-100 placeholder-slate-500 text-sm focus:outline-none focus:border-emerald-500 user-select-text" />
        <button onClick={() => setAdding(true)} className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-600 text-white text-sm font-medium touch-btn"><Plus size={16} /> Controlar produto</button>
      </div>
      {alerts.length > 0 && (
        <div className="px-3 pb-2 flex flex-col gap-1.5 shrink-0 max-h-40 overflow-y-auto">
          {alerts.map((a, i) => <div key={i} className={`flex items-center gap-2 text-xs px-3 py-1.5 rounded-lg border ${sevCls[a.severity]}`}><AlertTriangle size={13} className="shrink-0" /> {a.message}</div>)}
        </div>
      )}
      <div className="flex-1 overflow-y-auto">
        {items.length === 0 && <p className="text-slate-500 text-sm text-center py-8">Nenhum produto controlado. Toque em "Controlar produto", depois registre a entrada (compra) com quantidade, custo e validade.</p>}
        {filtered.map((p) => (
          <div key={p.id} className="px-4 py-3 border-b border-slate-800">
            <div className="flex items-center gap-3">
              <div className="flex-1 min-w-0">
                <div className="text-sm font-medium text-slate-200 truncate">{p.name}</div>
                <div className="text-xs text-slate-500">{p.categoryName} · custo {p.cost == null ? '—' : `R$ ${p.cost}`} · {p.avgDailyUse > 0 ? `${p.avgDailyUse}/dia` : 'sem consumo em 14d'}{p.daysLeft != null && ` · acaba em ~${p.daysLeft}d`}</div>
              </div>
              <div className="text-right shrink-0">
                <div className={`text-xl font-bold ${p.stockQty <= 0 ? 'text-rose-400' : p.minStock != null && p.stockQty <= p.minStock ? 'text-amber-400' : 'text-slate-100'}`}>{p.stockQty} <span className="text-xs font-normal text-slate-500">{p.stockUnit}</span></div>
                <div className="text-[10px] text-slate-500 flex items-center gap-1 justify-end">mín. <input defaultValue={p.minStock ?? ''} onBlur={(e) => e.target.value !== String(p.minStock ?? '') && saveMin(p, e.target.value)} className="w-12 bg-slate-800 border border-slate-700 rounded px-1 text-center text-slate-300 user-select-text" /></div>
              </div>
            </div>
            {p.lots.length > 0 && (
              <div className="mt-2 flex flex-wrap gap-1.5">
                {p.lots.map((l) => {
                  const days = l.expiresAt ? Math.floor((new Date(l.expiresAt + 'T12:00:00Z').getTime() - Date.now()) / 86400e3) : null
                  return <button key={l.id} onClick={() => { setLossFor({ p, lotId: l.id }); setLoss({ qty: '', note: '' }) }} title="Registrar perda deste lote" className={`text-[11px] px-2 py-1 rounded-lg border touch-btn ${days != null && days < 0 ? 'border-rose-600 text-rose-300' : days != null && days <= 7 ? 'border-amber-600 text-amber-300' : 'border-slate-600 text-slate-400'}`}>{l.qty} {p.stockUnit}{l.expiresAt ? ` · vence ${fmtDate(l.expiresAt)}` : ''}</button>
                })}
              </div>
            )}
            <div className="flex gap-2 mt-2">
              <button onClick={() => { setLotFor(p); setLot({ qty: '', unitCost: p.cost == null ? '' : String(p.cost), expiresAt: '', note: '', updateCost: true }); setErr('') }} className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-800 text-white text-xs touch-btn"><PackagePlus size={13} /> Entrada</button>
              <button onClick={() => { setAdjFor(p); setAdj({ qty: String(p.stockQty), note: '' }); setErr('') }} className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-700 text-slate-200 text-xs touch-btn"><ClipboardCheck size={13} /> Contagem</button>
              <button onClick={() => { setLossFor({ p, lotId: null }); setLoss({ qty: '', note: '' }); setErr('') }} className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-700 text-slate-200 text-xs touch-btn"><Trash2 size={13} /> Perda</button>
              <button onClick={() => openHist(p)} className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-700 text-slate-200 text-xs touch-btn"><History size={13} /></button>
              <div className="flex-1" />
              <button onClick={() => stopTracking(p)} className="text-[11px] text-slate-500 hover:text-rose-400 touch-btn">parar de controlar</button>
            </div>
          </div>
        ))}
      </div>
      {adding && (
        <Modal title="Controlar estoque de um produto" onClose={() => setAdding(false)}>
          <select className={inputCls} value={addId} onChange={(e) => setAddId(e.target.value)}><option value="">Escolha o produto</option>{untracked.map((p) => <option key={p.id} value={p.id}>{p.name.trim()}</option>)}</select>
          <button onClick={startTracking} disabled={!addId} className="w-full py-3 rounded-xl bg-emerald-600 text-white font-bold touch-btn disabled:opacity-40">Controlar</button>
        </Modal>
      )}
      {lotFor && (
        <Modal title={`Entrada: ${lotFor.name.trim()}`} onClose={() => setLotFor(null)}>
          <div className="grid grid-cols-2 gap-3">
            <Field label={`Quantidade (${lotFor.stockUnit})`}><input className={inputCls} type="number" value={lot.qty} onChange={(e) => setLot({ ...lot, qty: e.target.value })} autoFocus /></Field>
            <Field label="Custo unitário (R$)"><input className={inputCls} type="number" value={lot.unitCost} onChange={(e) => setLot({ ...lot, unitCost: e.target.value })} /></Field>
          </div>
          <Field label="Validade do lote (opcional)"><input className={inputCls} type="date" value={lot.expiresAt} onChange={(e) => setLot({ ...lot, expiresAt: e.target.value })} /></Field>
          <Field label="Observação"><input className={inputCls} value={lot.note} onChange={(e) => setLot({ ...lot, note: e.target.value })} placeholder="Fornecedor, nota..." /></Field>
          <label className="flex items-center gap-2 text-sm text-slate-300"><input type="checkbox" checked={lot.updateCost} onChange={(e) => setLot({ ...lot, updateCost: e.target.checked })} className="accent-emerald-500" /> Atualizar o custo do produto com este valor</label>
          {err && <p className="text-rose-400 text-xs">{err}</p>}
          <button onClick={saveLot} disabled={!lot.qty || Number(lot.qty) <= 0} className="w-full py-3 rounded-xl bg-emerald-600 text-white font-bold touch-btn disabled:opacity-40">Registrar entrada</button>
        </Modal>
      )}
      {adjFor && (
        <Modal title={`Contagem: ${adjFor.name.trim()}`} onClose={() => setAdjFor(null)}>
          <p className="text-xs text-slate-400">Saldo no sistema: <b>{adjFor.stockQty} {adjFor.stockUnit}</b>. Informe o que foi contado; a diferença fica registrada como ajuste.</p>
          <Field label="Quantidade contada"><input className={inputCls} type="number" value={adj.qty} onChange={(e) => setAdj({ ...adj, qty: e.target.value })} autoFocus /></Field>
          <Field label="Observação"><input className={inputCls} value={adj.note} onChange={(e) => setAdj({ ...adj, note: e.target.value })} /></Field>
          {err && <p className="text-rose-400 text-xs">{err}</p>}
          <button onClick={saveAdj} disabled={adj.qty === ''} className="w-full py-3 rounded-xl bg-emerald-600 text-white font-bold touch-btn disabled:opacity-40">Salvar contagem</button>
        </Modal>
      )}
      {lossFor && (
        <Modal title={`Perda: ${lossFor.p.name.trim()}`} onClose={() => setLossFor(null)}>
          <Field label={`Quantidade perdida (${lossFor.p.stockUnit})`}><input className={inputCls} type="number" value={loss.qty} onChange={(e) => setLoss({ ...loss, qty: e.target.value })} autoFocus /></Field>
          <Field label="Motivo"><input className={inputCls} value={loss.note} onChange={(e) => setLoss({ ...loss, note: e.target.value })} placeholder="Vencido, quebrou, cortesia..." /></Field>
          {err && <p className="text-rose-400 text-xs">{err}</p>}
          <button onClick={saveLoss} disabled={!loss.qty || Number(loss.qty) <= 0} className="w-full py-3 rounded-xl bg-rose-700 text-white font-bold touch-btn disabled:opacity-40">Registrar perda</button>
        </Modal>
      )}
      {histFor && (
        <Modal title={`Movimentos: ${histFor.name.trim()}`} onClose={() => setHistFor(null)}>
          {hist.length === 0 && <p className="text-slate-500 text-sm">Nenhum movimento</p>}
          {hist.map((m) => <div key={m.id} className="flex items-center gap-2 text-xs py-1.5 border-b border-slate-700/60"><span className="text-slate-500 w-24 shrink-0">{new Date(m.createdAt).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}</span><span className="text-slate-300 w-14">{MOV_LABEL[m.type] ?? m.type}</span><span className={`font-semibold w-14 text-right ${m.qty < 0 ? 'text-rose-300' : 'text-emerald-300'}`}>{m.qty > 0 ? '+' : ''}{m.qty}</span><span className="text-slate-500 truncate flex-1">{m.note ?? ''}</span></div>)}
        </Modal>
      )}
    </div>
  )
}
