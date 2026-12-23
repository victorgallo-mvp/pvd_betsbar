import { useEffect, useMemo, useState } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { ArrowLeft, Check, Users, User, MoreVertical, Printer, Banknote, CreditCard, Smartphone, Divide, ClipboardList, Receipt, DoorOpen, ChevronRight } from 'lucide-react'
import { computeShares } from '@pdv/shared'
import type { SaleDTO } from '@pdv/shared'
import { useSale } from '../stores/useSale'
import { useDevice } from '../hooks/useDevice'
import { CurrencyKeypad, formatCents } from '../components/CurrencyKeypad'
import { api } from '../lib/api'
import { track } from '../lib/diag'

// Pagamento em passos (Bets, FEATURE_PAYMENT_V2): quem paga → como → quanto.
// Regras: o que entra como pagamento nunca passa do que falta; troco é só informação;
// pagamento parcial mantém a ficha aberta e dá para voltar a lançar pedido.

type Method = 'cash' | 'debit' | 'credit' | 'pix'
const METHODS: { id: Method; label: string; icon: typeof Banknote; cls: string }[] = [
  { id: 'cash',   label: 'Dinheiro', icon: Banknote,   cls: 'bg-emerald-800 hover:bg-emerald-700 border-emerald-500' },
  { id: 'debit',  label: 'Débito',   icon: CreditCard, cls: 'bg-blue-800 hover:bg-blue-700 border-blue-500' },
  { id: 'credit', label: 'Crédito',  icon: CreditCard, cls: 'bg-rose-800 hover:bg-rose-700 border-rose-500' },
  { id: 'pix',    label: 'Pix',      icon: Smartphone, cls: 'bg-teal-800 hover:bg-teal-700 border-teal-500' },
]
const METHOD_LABEL: Record<string, string> = { cash: 'Dinheiro', debit: 'Débito', credit: 'Crédito', pix: 'Pix', voucher: 'Vale', conta_receita: 'Conta' }
const R$ = (c: number) => `R$ ${formatCents(c)}`
const fmtTime = (iso: string) => new Date(iso).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })

type Step = 'who' | 'how' | 'cash' | 'custom' | 'partial' | 'done'

export default function PagamentoV2() {
  const { saleId } = useParams<{ saleId: string }>()
  const [searchParams] = useSearchParams()
  const navigate = useNavigate()
  const { saleOperator, currentSale, loadSale, registerPayment, cancelSale, clearSale, isLoading } = useSale()
  const { isPOS } = useDevice()

  const [payGuest, setPayGuest] = useState<string | null>(searchParams.get('guest'))
  const [step, setStep] = useState<Step | null>(null)
  const [method, setMethod] = useState<Method | null>(null)
  const [chargeCents, setChargeCents] = useState(0)     // quanto esta parcela cobra
  const [receivedCents, setReceivedCents] = useState(0) // dinheiro: quanto o cliente entregou
  const [keypad, setKeypad] = useState(false)
  const [confirm, setConfirm] = useState<{ method: Method; cents: number } | null>(null)
  const [lastPaid, setLastPaid] = useState(0)
  const [menu, setMenu] = useState(false)
  const [closing, setClosing] = useState(false)
  const [closeReason, setCloseReason] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [printed, setPrinted] = useState(false)

  useEffect(() => { if (!saleOperator) navigate('/venda') }, [saleOperator, navigate])
  useEffect(() => {
    if (!saleId) return
    const shown = useSale.getState().currentSale
    track('pagamento_mount', { saleId, v2: true, shownSaleId: shown?.id ?? null, shownTable: shown?.tableNumber ?? null, mismatch: !!shown && shown.id !== saleId })
    loadSale(saleId)
    // Volta do fundo: recarrega (outro aparelho pode ter recebido)
    const onVisible = () => { if (document.visibilityState === 'visible') loadSale(saleId) }
    document.addEventListener('visibilitychange', onVisible)
    return () => document.removeEventListener('visibilitychange', onVisible)
  }, [saleId, loadSale])

  const sale = currentSale?.id === saleId ? currentSale : null
  const shares = useMemo(() => (sale ? computeShares(sale) : null), [sale])
  const hasGuests = (sale?.guests.length ?? 0) > 0
  const totalCents = Math.round((sale?.total ?? 0) * 100)
  const paidCents = Math.round((sale?.payments.reduce((s, p) => s + p.amount, 0) ?? 0) * 100)
  const residualCents = Math.max(0, totalCents - paidCents)
  const selectedShare = payGuest && shares ? shares.guests.find((g) => g.guestId === payGuest) ?? null : null
  const dueCents = selectedShare ? selectedShare.dueCents : residualCents
  const alreadyClosed = !!sale && (sale.status === 'paid' || sale.status === 'cancelled')

  // Primeiro passo: quem paga (se há pessoas) ou direto "como"
  useEffect(() => {
    if (!sale || step !== null) return
    if (searchParams.get('guest')) setStep('how')
    else setStep(hasGuests ? 'who' : 'how')
    setChargeCents(dueCents)
  }, [sale?.id]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (sale && step !== null) track('pagamento_loaded', { saleId, v2: true, tableNumber: sale.tableNumber, status: sale.status, total: sale.total, paid: paidCents / 100 })
  }, [sale?.id, step !== null]) // eslint-disable-line react-hooks/exhaustive-deps

  const pickGuest = (guestId: string | null) => {
    setPayGuest(guestId)
    const due = guestId && shares ? shares.guests.find((g) => g.guestId === guestId)?.dueCents ?? 0 : residualCents
    setChargeCents(due); setMethod(null); setStep('how')
  }
  const goHow = (cents = dueCents) => { setChargeCents(cents); setMethod(null); setKeypad(false); setStep('how') }

  // Registra uma parcela. Dinheiro: cobra min(recebido, a cobrar). Outros: cobra exatamente.
  const pay = async (m: Method, cents: number) => {
    if (!saleId || cents <= 0) return
    const amount = Math.min(cents, dueCents) // nunca grava mais do que falta
    setError(null)
    track('pay', { saleId, v2: true, method: m, amount: amount / 100, cents, guestId: payGuest, due: dueCents / 100 })
    let result: SaleDTO
    try { result = await registerPayment(saleId, m, amount / 100, payGuest) }
    catch (err) { const msg = (err as Error).message || 'Não foi possível registrar o pagamento.'; track('pay_failed', { saleId, error: msg }); setError(msg); setConfirm(null); return }
    track('pay_ok', { saleId, v2: true, status: result.status, total: result.total, paid: result.payments.reduce((s, p) => s + p.amount, 0) })
    setConfirm(null); setLastPaid(amount)
    if (result.status === 'paid') {
      setStep('done')
      if (result.type !== 'table') api.post(`/print/sale/${saleId}`, {}).catch(() => {})
      setTimeout(() => { clearSale(); navigate(result.type === 'table' ? '/mesa' : '/') }, 2500)
    } else {
      setStep('partial')
      // parte da pessoa fechou: próxima cobrança volta para a mesa
      const after = payGuest ? computeShares(result).guests.find((g) => g.guestId === payGuest) : null
      if (payGuest && (!after || after.dueCents <= 0)) setPayGuest(null)
    }
  }

  const onMethod = (m: Method) => {
    setMethod(m)
    if (m === 'cash') { setReceivedCents(chargeCents); setKeypad(false); setStep('cash'); return }
    setConfirm({ method: m, cents: chargeCents })
  }

  const printReceipt = async () => {
    if (!saleId) return
    try { await api.post(`/print/sale/${saleId}`, {}); setPrinted(true) } catch (e) { setError((e as Error).message) }
  }

  const closeTable = async () => {
    if (!saleId) return
    track('close_table', { saleId, v2: true, reason: closeReason, items: sale?.items.filter((i) => !i.cancelled).length ?? 0, total: sale?.total ?? 0 })
    await cancelSale(saleId)
    navigate('/mesa')
  }
  const canCloseWithItems = saleOperator?.role === 'admin' || saleOperator?.role === 'operator'
  const activeItems = sale?.items.filter((i) => !i.cancelled) ?? []

  // ── Cabeçalho ───────────────────────────────────────────────
  const header = (
    <div className="flex items-center gap-3 px-4 py-2 bg-slate-800 border-b border-slate-700 shrink-0">
      <button onClick={() => (step === 'how' && hasGuests && !searchParams.get('guest') ? setStep('who') : step === 'cash' || step === 'custom' ? goHow() : navigate(`/comanda/${saleId}`))} className="text-slate-400 hover:text-slate-200 touch-btn"><ArrowLeft size={22} /></button>
      <span className="bg-emerald-700 text-white px-3 py-1 rounded-full text-sm font-bold">{sale?.tableNumber ? `Mesa ${sale.tableNumber}` : sale?.type === 'delivery' ? 'Delivery' : 'Balcão'}</span>
      <span className="text-slate-200 text-sm font-medium truncate flex-1">{sale?.customerName ?? ''}</span>
      <span className="text-slate-500 text-xs shrink-0">{saleOperator?.name}</span>
      {sale?.type === 'table' && !alreadyClosed && (
        <div className="relative">
          <button onClick={() => setMenu((v) => !v)} className="text-slate-400 hover:text-slate-200 touch-btn"><MoreVertical size={20} /></button>
          {menu && (
            <div className="absolute right-0 top-8 bg-slate-800 border border-slate-600 rounded-xl shadow-2xl z-40 w-56 overflow-hidden">
              <button onClick={() => { setMenu(false); navigate(`/comanda/${saleId}`) }} className="w-full text-left px-4 py-3 text-sm text-slate-200 hover:bg-slate-700 flex items-center gap-2 touch-btn"><ClipboardList size={14} /> Voltar à comanda</button>
              <button onClick={() => { setMenu(false); setCloseReason(''); setClosing(true) }} className="w-full text-left px-4 py-3 text-sm text-rose-300 hover:bg-slate-700 flex items-center gap-2 touch-btn"><DoorOpen size={14} /> Cancelar ficha e liberar mesa</button>
            </div>
          )}
        </div>
      )}
    </div>
  )

  // Valor em destaque + progresso
  const amountHeader = (
    <div className="px-4 pt-4 pb-2 shrink-0">
      <div className="text-xs uppercase text-slate-500">{selectedShare ? `Parte de ${selectedShare.name}` : paidCents > 0 ? 'Falta pagar' : 'Total da conta'}</div>
      <div className="text-4xl font-mono font-bold text-slate-100">{R$(selectedShare ? selectedShare.dueCents : residualCents)}</div>
      {paidCents > 0 && (
        <div className="mt-2">
          <div className="h-1.5 rounded-full bg-slate-700 overflow-hidden"><div className="h-full bg-emerald-500" style={{ width: `${Math.min(100, (paidCents / Math.max(1, totalCents)) * 100)}%` }} /></div>
          <div className="flex justify-between text-[11px] mt-1"><span className="text-emerald-400">pago {R$(paidCents)}</span><span className="text-slate-500">total {R$(totalCents)}</span></div>
        </div>
      )}
    </div>
  )

  // ── Telas por passo ─────────────────────────────────────────
  const whoStep = shares && (
    <div className="flex-1 overflow-y-auto px-4 pb-4 flex flex-col gap-2">
      <div className="text-sm text-slate-400 mb-1 flex items-center gap-2"><User size={14} /> Quem está pagando?</div>
      <button onClick={() => pickGuest(null)} className="w-full flex items-center gap-3 px-4 py-4 rounded-2xl bg-emerald-800 hover:bg-emerald-700 text-white touch-btn">
        <Users size={20} /><span className="flex-1 text-left font-semibold">Mesa toda</span><span className="font-mono font-bold">{R$(residualCents)}</span><ChevronRight size={18} className="opacity-60" />
      </button>
      {shares.guests.map((g) => {
        const quit = g.dueCents === 0
        return (
          <button key={g.guestId} onClick={() => !quit && pickGuest(g.guestId)} disabled={quit}
            className={`w-full flex items-center gap-3 px-4 py-3.5 rounded-2xl touch-btn ${quit ? 'bg-slate-800/60 text-slate-500' : 'bg-slate-700 hover:bg-slate-600 text-slate-100'}`}>
            <span className={`w-5 h-5 rounded-full flex items-center justify-center ${quit ? 'bg-emerald-600' : 'bg-slate-600'}`}>{quit && <Check size={12} className="text-white" />}</span>
            <span className="flex-1 text-left"><span className={`block font-medium ${quit ? 'line-through' : ''}`}>{g.name}</span>{g.paidCents > 0 && !quit && <span className="block text-[11px] text-emerald-400">já pagou {R$(g.paidCents)}</span>}</span>
            <span className="font-mono font-bold">{quit ? 'pago' : R$(g.dueCents)}</span>
            {!quit && <ChevronRight size={18} className="opacity-60" />}
          </button>
        )
      })}
      {shares.sharedCents > 0 && <p className="text-[11px] text-slate-500 px-1">Itens lançados "na mesa" ({R$(shares.sharedCents)}) ficam na conta da mesa toda.</p>}
    </div>
  )

  const howStep = (
    <div className="flex-1 overflow-y-auto px-4 pb-4 flex flex-col gap-3">
      {chargeCents !== dueCents && (
        <div className="flex items-center justify-between bg-slate-800 rounded-xl px-3 py-2 border border-amber-700">
          <span className="text-xs text-slate-400">Cobrando agora</span><span className="font-mono font-bold text-amber-300">{R$(chargeCents)}</span>
          <button onClick={() => goHow()} className="text-xs text-slate-400 underline touch-btn">voltar ao total</button>
        </div>
      )}
      <div className="text-sm text-slate-400 flex items-center gap-2"><Receipt size={14} /> Como vai pagar?</div>
      <div className="grid grid-cols-2 gap-3">
        {METHODS.map((m) => { const Icon = m.icon; return (
          <button key={m.id} onClick={() => onMethod(m.id)} disabled={chargeCents <= 0}
            className={`${m.cls} border-2 rounded-2xl py-6 flex flex-col items-center gap-2 text-white font-bold text-lg touch-btn disabled:opacity-40`}>
            <Icon size={28} />{m.label}
          </button>
        ) })}
      </div>
      <button onClick={() => { setKeypad(true); setStep('custom') }} className="w-full py-3 rounded-xl border-2 border-dashed border-slate-600 text-slate-300 text-sm font-medium touch-btn flex items-center justify-center gap-2">
        <Divide size={16} /> Outro valor ou dividir
      </button>
      {hasGuests && !payGuest && !searchParams.get('guest') && <button onClick={() => setStep('who')} className="text-xs text-sky-400 self-center touch-btn">cobrar de uma pessoa</button>}
      {error && <div role="alert" className="bg-amber-500/15 border border-amber-500/40 text-amber-200 rounded-xl px-4 py-3 text-sm text-center">{error}</div>}
    </div>
  )

  const cashStep = (
    <div className="flex-1 overflow-y-auto px-4 pb-4 flex flex-col gap-3">
      <div className="text-sm text-slate-400 flex items-center gap-2"><Banknote size={14} /> Quanto o cliente entregou? <span className="ml-auto text-slate-500">a cobrar {R$(chargeCents)}</span></div>
      <div className="grid grid-cols-2 gap-2">
        <div className="bg-slate-800 rounded-xl px-3 py-2"><div className="text-xs text-slate-500">Recebido</div><div className="text-2xl font-mono font-bold text-slate-100">{R$(receivedCents)}</div></div>
        <div className={`rounded-xl px-3 py-2 ${receivedCents > chargeCents ? 'bg-amber-900/40 border border-amber-700' : 'bg-slate-800'}`}><div className="text-xs text-slate-500">Troco</div><div className={`text-2xl font-mono font-bold ${receivedCents > chargeCents ? 'text-amber-300' : 'text-slate-500'}`}>{R$(Math.max(0, receivedCents - chargeCents))}</div></div>
      </div>
      <div className="grid grid-cols-3 gap-2">
        <button onClick={() => setReceivedCents(chargeCents)} className={`py-3 rounded-xl font-bold touch-btn ${receivedCents === chargeCents ? 'bg-emerald-600 text-white' : 'bg-emerald-900/50 text-emerald-200'}`}>Exato</button>
        {[20_00, 50_00, 100_00, 200_00].filter((b) => b >= chargeCents || b === 20_00).slice(0, 4).map((b) => (
          <button key={b} onClick={() => setReceivedCents(b)} className={`py-3 rounded-xl font-bold touch-btn ${receivedCents === b ? 'bg-emerald-600 text-white' : 'bg-slate-700 text-slate-200'}`}>R$ {b / 100}</button>
        ))}
        <button onClick={() => setKeypad((v) => !v)} className={`py-3 rounded-xl font-bold touch-btn ${keypad ? 'bg-slate-600 text-white' : 'bg-slate-700 text-slate-300'}`}>Digitar</button>
      </div>
      {keypad && <CurrencyKeypad cents={receivedCents} onChange={setReceivedCents} disabled={isLoading} className="h-56" />}
      {receivedCents > 0 && receivedCents < chargeCents && <p className="text-xs text-amber-300 text-center">Recebido menor que o valor: entra {R$(receivedCents)} e continua faltando {R$(chargeCents - receivedCents)}.</p>}
      {error && <div role="alert" className="bg-amber-500/15 border border-amber-500/40 text-amber-200 rounded-xl px-4 py-3 text-sm text-center">{error}</div>}
      <button onClick={() => pay('cash', receivedCents)} disabled={isLoading || receivedCents <= 0}
        className="w-full py-5 rounded-2xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xl touch-btn disabled:opacity-40">
        {isLoading ? '...' : receivedCents > chargeCents ? `Confirmar e dar troco de ${R$(receivedCents - chargeCents)}` : `Confirmar ${R$(Math.min(receivedCents, chargeCents))}`}
      </button>
    </div>
  )

  const customStep = (
    <div className="flex-1 overflow-y-auto px-4 pb-4 flex flex-col gap-3">
      <div className="text-sm text-slate-400 flex items-center gap-2"><Divide size={14} /> Quanto cobrar agora? <span className="ml-auto text-slate-500">falta {R$(dueCents)}</span></div>
      <div className="bg-slate-800 rounded-xl px-3 py-2"><div className="text-xs text-slate-500">A cobrar</div><div className="text-3xl font-mono font-bold text-slate-100">{R$(chargeCents)}</div></div>
      <div className="grid grid-cols-4 gap-2">
        {[2, 3, 4, 5].map((n) => (
          <button key={n} onClick={() => setChargeCents(Math.ceil(dueCents / n))} className={`py-3 rounded-xl font-bold touch-btn ${chargeCents === Math.ceil(dueCents / n) ? 'bg-sky-600 text-white' : 'bg-slate-700 text-slate-200'}`}>÷{n}</button>
        ))}
      </div>
      <CurrencyKeypad cents={chargeCents} onChange={(c) => setChargeCents(Math.min(c, dueCents))} disabled={isLoading} className="h-56" />
      <p className="text-[11px] text-slate-500 text-center">Pagar uma parte mantém a mesa aberta: dá para continuar lançando pedidos e receber o resto depois.</p>
      <button onClick={() => { setKeypad(false); setStep('how') }} disabled={chargeCents <= 0} className="w-full py-4 rounded-2xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-lg touch-btn disabled:opacity-40">Cobrar {R$(chargeCents)} →</button>
    </div>
  )

  const partialStep = (
    <div className="flex-1 overflow-y-auto px-4 pb-4 flex flex-col gap-3 items-center text-center">
      <div className="w-16 h-16 rounded-full bg-emerald-600 flex items-center justify-center mt-2"><Check size={36} className="text-white" /></div>
      <div className="text-xl font-bold text-emerald-400">Recebido {R$(lastPaid)}</div>
      <div className="text-slate-300">Ainda falta <span className="font-mono font-bold text-amber-300">{R$(residualCents)}</span>. A mesa continua aberta.</div>
      <div className="w-full grid gap-2 mt-2">
        <button onClick={() => (hasGuests ? setStep('who') : goHow(residualCents))} className="w-full py-4 rounded-2xl bg-emerald-700 hover:bg-emerald-600 text-white font-bold text-lg touch-btn">Receber mais</button>
        <button onClick={() => navigate(`/comanda/${saleId}`)} className="w-full py-4 rounded-2xl bg-slate-700 hover:bg-slate-600 text-slate-100 font-semibold touch-btn flex items-center justify-center gap-2"><ClipboardList size={18} /> Voltar à comanda e continuar lançando</button>
        <button onClick={() => { clearSale(); navigate('/mesa') }} className="w-full py-3 rounded-2xl text-slate-400 touch-btn">Mesas</button>
      </div>
    </div>
  )

  const doneStep = (
    <div className="flex-1 flex flex-col items-center justify-center gap-4 text-center px-4">
      <div className="w-20 h-20 rounded-full bg-emerald-600 flex items-center justify-center"><Check size={44} className="text-white" /></div>
      <div className="text-2xl font-bold text-emerald-400">Conta quitada</div>
      <div className="text-slate-400 text-sm">{R$(totalCents)} · {sale?.payments.map((p) => `${METHOD_LABEL[p.method] ?? p.method} ${R$(Math.round(p.amount * 100))}`).join(' + ')}</div>
      <div className="text-slate-500 text-xs">{sale?.type === 'table' ? 'Voltando para as mesas...' : 'Gerando comprovante...'}</div>
    </div>
  )

  // Ficha já fechada (outro aparelho recebeu, ou cancelada)
  const closedView = sale && (
    <div className="flex-1 flex flex-col items-center justify-center gap-4 text-center px-6">
      <div className={`w-20 h-20 rounded-full flex items-center justify-center ${sale.status === 'paid' ? 'bg-emerald-700' : 'bg-slate-700'}`}><Check size={40} className="text-white" /></div>
      <div className="text-xl font-bold text-slate-100">{sale.status === 'paid' ? 'Esta ficha já foi paga' : 'Esta ficha foi cancelada'}</div>
      {sale.status === 'paid' && (
        <div className="text-slate-400 text-sm">
          {sale.closedAt && <>às {fmtTime(sale.closedAt)} · </>}{sale.payments.map((p) => `${METHOD_LABEL[p.method] ?? p.method} ${R$(Math.round(p.amount * 100))} (${fmtTime(p.paidAt)})`).join(' + ')}
        </div>
      )}
      <p className="text-slate-500 text-xs">Nada a receber aqui. Se precisar corrigir a forma de pagamento, fale com o caixa.</p>
      <div className="flex gap-2 w-full max-w-xs">
        {sale.status === 'paid' && <button onClick={printReceipt} className="flex-1 py-3 rounded-xl bg-slate-700 text-slate-100 font-semibold touch-btn flex items-center justify-center gap-2"><Printer size={16} /> {printed ? 'Enviado ✓' : 'Reimprimir'}</button>}
        <button onClick={() => { clearSale(); navigate('/mesa') }} className="flex-1 py-3 rounded-xl bg-emerald-700 text-white font-bold touch-btn">Mesas</button>
      </div>
      {error && <p className="text-amber-300 text-xs">{error}</p>}
    </div>
  )

  const emptyView = sale && totalCents === 0 && (
    <div className="flex-1 flex flex-col items-center justify-center gap-4 text-center px-6">
      <div className="text-slate-300 font-semibold">Mesa sem consumo</div>
      <p className="text-slate-500 text-sm">Não há nada a receber. Para liberar a mesa, cancele a ficha.</p>
      <button onClick={() => { setCloseReason('sem consumo'); setClosing(true) }} className="px-5 py-3 rounded-xl bg-rose-800 text-white font-bold touch-btn flex items-center gap-2"><DoorOpen size={16} /> Liberar mesa</button>
      <button onClick={() => navigate(`/comanda/${saleId}`)} className="text-slate-400 text-sm touch-btn">Voltar à comanda</button>
    </div>
  )

  // Confirmação para cartão / pix
  const confirmModal = confirm && (
    <div className="fixed inset-0 bg-black/70 flex items-center justify-center z-50 p-4">
      <div className="bg-slate-800 rounded-2xl p-6 w-full max-w-sm border border-slate-700 shadow-2xl flex flex-col gap-4 text-center">
        <div className="text-slate-400 text-sm">Receber no {METHOD_LABEL[confirm.method]}</div>
        <div className="text-4xl font-mono font-bold text-slate-100">{R$(confirm.cents)}</div>
        {selectedShare && <div className="text-xs text-sky-300">parte de {selectedShare.name}</div>}
        {error && <div role="alert" className="bg-amber-500/15 border border-amber-500/40 text-amber-200 rounded-xl px-4 py-2 text-sm">{error}</div>}
        <div className="flex gap-3">
          <button onClick={() => { setConfirm(null); setError(null) }} className="flex-1 py-3 rounded-xl bg-slate-700 text-slate-300 touch-btn">Voltar</button>
          <button onClick={() => pay(confirm.method, confirm.cents)} disabled={isLoading} className="flex-1 py-3 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold touch-btn disabled:opacity-40">{isLoading ? '...' : 'Confirmar'}</button>
        </div>
      </div>
    </div>
  )

  // Cancelar ficha: mostra o que será perdido e pede motivo
  const closeModal = closing && sale && (
    <div className="fixed inset-0 bg-black/70 flex items-center justify-center z-50 p-4">
      <div className="bg-slate-800 rounded-2xl p-6 w-full max-w-sm border border-slate-700 shadow-2xl flex flex-col gap-3">
        <div className="flex items-center gap-2 text-rose-300 font-semibold"><DoorOpen size={18} /> Cancelar ficha e liberar a mesa</div>
        {activeItems.length > 0 ? (
          <>
            <p className="text-slate-300 text-sm">Esta ficha tem <b>{activeItems.length} item{activeItems.length === 1 ? '' : 's'}</b> somando <b>{R$(totalCents)}</b>{paidCents > 0 && <> e já recebeu {R$(paidCents)}</>}. Cancelar apaga a cobrança: a venda não entra no caixa.</p>
            {!canCloseWithItems && <p className="text-amber-300 text-xs">Só operador ou admin pode cancelar ficha com itens. Para receber, volte e use Receber.</p>}
          </>
        ) : <p className="text-slate-400 text-sm">Ficha sem itens. A mesa fica livre.</p>}
        <input value={closeReason} onChange={(e) => setCloseReason(e.target.value)} placeholder="Motivo (ex: cliente saiu sem pagar, ficha duplicada)" className="bg-slate-700 border border-slate-600 rounded-xl px-4 py-2.5 text-slate-100 text-sm focus:outline-none focus:border-rose-500" />
        <div className="flex gap-3">
          <button onClick={() => setClosing(false)} className="flex-1 py-3 rounded-xl bg-slate-700 text-slate-300 touch-btn">Voltar</button>
          <button onClick={closeTable} disabled={isLoading || (activeItems.length > 0 && (!canCloseWithItems || closeReason.trim().length < 3))} className="flex-1 py-3 rounded-xl bg-rose-700 hover:bg-rose-600 text-white font-bold touch-btn disabled:opacity-40">Cancelar ficha</button>
        </div>
      </div>
    </div>
  )

  const body = !sale ? <div className="flex-1 flex items-center justify-center text-slate-500 text-sm">Carregando...</div>
    : alreadyClosed && step !== 'done' ? closedView
    : totalCents === 0 ? emptyView
    : step === 'who' ? whoStep : step === 'cash' ? cashStep : step === 'custom' ? customStep : step === 'partial' ? partialStep : step === 'done' ? doneStep : howStep

  const showAmount = !!sale && !alreadyClosed && totalCents > 0 && step !== 'partial' && step !== 'done'

  // Resumo dos itens (tablet: coluna lateral; POS: só no passo "como", recolhido)
  const summary = sale && (
    <div className="bg-slate-800 rounded-xl p-3 border border-slate-700 text-xs space-y-1">
      {activeItems.map((item) => (
        <div key={item.id} className="flex justify-between text-slate-400"><span>{item.qty}× {item.productName}</span><span>{R$(Math.round(item.subtotal * 100))}</span></div>
      ))}
      <div className="border-t border-slate-700 pt-1 flex justify-between font-bold text-slate-200"><span>Total</span><span className="text-emerald-400">{R$(totalCents)}</span></div>
      {sale.payments.map((p) => <div key={p.id} className="flex justify-between text-emerald-400/80"><span>{METHOD_LABEL[p.method] ?? p.method} {fmtTime(p.paidAt)}</span><span>- {R$(Math.round(p.amount * 100))}</span></div>)}
    </div>
  )

  if (isPOS) {
    return (
      <div className="h-full flex flex-col bg-slate-900" onClick={() => menu && setMenu(false)}>
        {confirmModal}{closeModal}
        {header}
        {showAmount && amountHeader}
        {body}
        {step === 'how' && sale && !alreadyClosed && totalCents > 0 && <div className="px-4 pb-4 shrink-0">{summary}</div>}
      </div>
    )
  }
  return (
    <div className="h-full flex flex-col bg-slate-900" onClick={() => menu && setMenu(false)}>
      {confirmModal}{closeModal}
      {header}
      <div className="flex-1 flex min-h-0">
        <div className="w-[30%] border-r border-slate-700 p-3 overflow-y-auto">{summary}</div>
        <div className="flex-1 flex flex-col min-h-0">
          {showAmount && amountHeader}
          {body}
        </div>
      </div>
    </div>
  )
}
