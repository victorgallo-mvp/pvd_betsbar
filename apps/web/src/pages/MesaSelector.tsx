import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { ArrowLeft, ShoppingBag, Bike, LogOut, User, Plus, UserPlus, X, Phone, Layers } from 'lucide-react'
import { useTables } from '../stores/useTables'
import { useSale } from '../stores/useSale'
import { api } from '../lib/api'
import type { SaleDTO, TableDTO, CustomerDTO } from '@pdv/shared'
import { useDevice } from '../hooks/useDevice'
import { MesaCard } from '../components/MesaCard'
import { NumericKeypad } from '../components/NumericKeypad'
import { track } from '../lib/diag'
import { useFeatures } from '../lib/features'
import { CustomerPicker } from '../components/CustomerPicker'

export default function MesaSelector() {
  const navigate = useNavigate()
  const { tables, fetchTables, isLoading, fetchError } = useTables()
  const { saleOperator, openSale, clearSaleOperator } = useSale()
  const { isPOS } = useDevice()
  const features = useFeatures()

  const [inputNum, setInputNum] = useState('')
  const [busyMsg, setBusyMsg] = useState('')
  const [pendingTable, setPendingTable] = useState<TableDTO | null>(null)
  const [nameInput, setNameInput] = useState('')
  const nameRef = useRef<HTMLInputElement>(null)
  // Divisão por pessoa: nomes informados já na abertura (opcional)
  const [guestInput, setGuestInput] = useState('')
  const [guestNames, setGuestNames] = useState<string[]>([])
  // CRM: cliente cadastrado ligado a cada pessoa (por nome)
  const [guestCustomers, setGuestCustomers] = useState<Record<string, string>>({})
  const [guestLinked, setGuestLinked] = useState<CustomerDTO | null>(null)

  // CRM (Bets): sugestões de clientes cadastrados ao digitar o nome; cadastro rápido
  const [suggestions, setSuggestions] = useState<CustomerDTO[]>([])
  const [linkedCustomer, setLinkedCustomer] = useState<CustomerDTO | null>(null)
  const [quickReg, setQuickReg] = useState(false)
  const [quickPhone, setQuickPhone] = useState('')
  const [quickErr, setQuickErr] = useState('')
  const [welcomeCode, setWelcomeCode] = useState<string | null>(null)
  // Submesas: fichas ativas do número tocado
  const [subTables, setSubTables] = useState<{ table: TableDTO; sales: SaleDTO[] } | null>(null)
  const [openAsSubTable, setOpenAsSubTable] = useState(false)

  const [addingTable, setAddingTable] = useState(false)
  const [addTableNum, setAddTableNum] = useState('')
  const [addTableError, setAddTableError] = useState('')
  const addTableRef = useRef<HTMLInputElement>(null)

  useEffect(() => { if (!saleOperator) navigate('/venda') }, [saleOperator, navigate])
  useEffect(() => { fetchTables() }, [fetchTables])

  // Recarrega ao voltar do background (tablet dormiu = WS morto + lista desatualizada)
  useEffect(() => {
    const onVisible = () => { if (document.visibilityState === 'visible') fetchTables() }
    document.addEventListener('visibilitychange', onVisible)
    return () => document.removeEventListener('visibilitychange', onVisible)
  }, [fetchTables])

  // Busca clientes cadastrados conforme o nome é digitado (só com CRM ligado)
  useEffect(() => {
    if (!features.crm || !pendingTable) return
    const q = nameInput.trim()
    if (linkedCustomer && q === linkedCustomer.name) return
    if (q.length < 2) { setSuggestions([]); return }
    const t = setTimeout(() => {
      api.get<CustomerDTO[]>(`/customers?q=${encodeURIComponent(q)}&limit=4`).then(setSuggestions).catch(() => setSuggestions([]))
    }, 250)
    return () => clearTimeout(t)
  }, [nameInput, features.crm, pendingTable, linkedCustomer])

  const pickCustomer = (c: CustomerDTO) => {
    setLinkedCustomer(c); setNameInput(c.nickname || c.name.split(' ')[0] || c.name); setSuggestions([])
    track('crm_pick_customer', { tableNumber: pendingTable?.number ?? null, customerId: c.id })
  }

  const quickRegister = async () => {
    setQuickErr('')
    try {
      const c = await api.post<CustomerDTO & { welcome?: { coupon: { code: string } } | null }>('/customers', { name: nameInput.trim(), phone: quickPhone, consentPromo: true })
      setLinkedCustomer(c); setQuickReg(false); setQuickPhone('')
      if (c.welcome?.coupon?.code) setWelcomeCode(c.welcome.coupon.code)
      track('crm_quick_register', { tableNumber: pendingTable?.number ?? null, customerId: c.id, welcome: !!c.welcome })
    } catch (e) { setQuickErr((e as Error).message) }
  }

  const handleSelectMesa = async (tableNumber: number, via: 'card' | 'keypad' = 'card') => {
    const table = tables.find((t) => t.number === tableNumber)
    track('tap', { tableNumber, via, found: !!table, status: table?.status ?? null, cardName: table?.customerName ?? null, tablesLoaded: tables.length })
    if (!table) { setBusyMsg(`Mesa ${tableNumber} não existe`); setTimeout(() => setBusyMsg(''), 2000); return }

    if ((table.status === 'awaiting_payment' || table.status === 'open') && features.subTables) {
      // Submesas: lista as fichas do número e deixa abrir outra
      try {
        const sales = await api.get<SaleDTO[]>(`/tables/${table.id}/active-sales`)
        track('tap_ok', { tableNumber, saleId: sales[0]?.id ?? null, saleTable: tableNumber, customerName: sales[0]?.customerName ?? null, items: sales.reduce((a, s) => a + s.items.length, 0), subTables: sales.length })
        if (sales.length === 1 && sales[0]) { navigate(sales[0].status === 'awaiting_payment' ? `/pagamento/${sales[0].id}` : `/comanda/${sales[0].id}`); return }
        setSubTables({ table, sales })
      } catch (err) {
        track('tap_failed', { tableNumber, error: (err as Error).message })
        throw err
      }
      return
    }

    if (table.status === 'awaiting_payment' || table.status === 'open') {
      // Comportamento original: falha no GET não mostra nada (fica registrada no diagnóstico)
      let sale: SaleDTO
      try {
        sale = await api.get<SaleDTO>(`/tables/${table.id}/active-sale`)
      } catch (err) {
        track('tap_failed', { tableNumber, error: (err as Error).message })
        throw err
      }
      track('tap_ok', { tableNumber, saleId: sale.id, saleTable: sale.tableNumber, customerName: sale.customerName, items: sale.items.length })
      if (sale.tableNumber !== tableNumber) {
        track('conflict.tap_table_mismatch', { tableNumber, saleId: sale.id, saleTable: sale.tableNumber })
      }
      navigate(table.status === 'awaiting_payment' ? `/pagamento/${sale.id}` : `/comanda/${sale.id}`)
      return
    }

    // Free table → show name modal
    openNameModal(table, false)
  }

  const openNameModal = (table: TableDTO, asSubTable: boolean) => {
    setNameInput('')
    setGuestInput('')
    setGuestNames([])
    setGuestCustomers({}); setGuestLinked(null)
    setSuggestions([]); setLinkedCustomer(null); setQuickReg(false); setQuickPhone(''); setQuickErr('')
    setOpenAsSubTable(asSubTable)
    setSubTables(null)
    setPendingTable(table)
    setTimeout(() => nameRef.current?.focus(), 50)
  }

  const handleConfirmOpen = async () => {
    if (!pendingTable || !saleOperator) return
    setPendingTable(null)
    setBusyMsg('Abrindo mesa...')
    const typedName = nameInput.trim() || undefined
    // Nome ainda no campo e não confirmado com "+" também entra
    const pendingGuest = guestInput.trim()
    const names = [...guestNames, ...(pendingGuest && !guestNames.includes(pendingGuest) ? [pendingGuest] : [])]
    const pendingCustomers = { ...guestCustomers, ...(pendingGuest && guestLinked ? { [pendingGuest]: guestLinked.id } : {}) }
    const guests = names.map((n) => (features.crm && pendingCustomers[n] ? { name: n, customerId: pendingCustomers[n] } : n))
    track('open', { tableNumber: pendingTable.number, customerName: typedName ?? null, guests, customerId: linkedCustomer?.id ?? null, subTable: openAsSubTable })
    try {
      const sale = await openSale({
        type: 'table',
        tableId: pendingTable.id,
        operatorId: saleOperator.id,
        customerName: typedName,
        ...(guests.length > 0 && { guests }),
        ...(linkedCustomer && { customerId: linkedCustomer.id }),
        ...(openAsSubTable && { newTab: true }),
      })
      const reused = !openAsSubTable && (sale.items.length > 0 || (sale.customerName ?? null) !== (typedName ?? null))
      track(reused ? 'conflict.open_returned_existing' : 'open_ok', {
        tableNumber: pendingTable.number, saleId: sale.id, saleTable: sale.tableNumber,
        typedName: typedName ?? null, returnedName: sale.customerName, items: sale.items.length,
      })
      navigate(`/comanda/${sale.id}`)
    } catch (err) {
      track('open_failed', { tableNumber: pendingTable.number, error: (err as Error).message })
      setBusyMsg('Erro ao abrir mesa')
      setTimeout(() => setBusyMsg(''), 2000)
    }
  }

  const addGuestName = () => {
    const name = guestInput.trim()
    if (!name) return
    if (!guestNames.includes(name)) setGuestNames((g) => [...g, name])
    if (guestLinked) setGuestCustomers((m) => ({ ...m, [name]: guestLinked.id }))
    setGuestInput(''); setGuestLinked(null)
  }

  const handleOk = () => {
    const num = Number(inputNum)
    if (!num) return
    setInputNum('')
    handleSelectMesa(num, 'keypad')
  }

  const handleAddTable = async () => {
    const num = parseInt(addTableNum)
    if (!num || num < 1 || num > 99) { setAddTableError('Número inválido (1–99)'); return }
    if (tables.some((t) => t.number === num)) { setAddTableError(`Mesa ${num} já existe`); return }
    setAddTableError('')
    try {
      track('table_create', { tableNumber: num })
      await api.post('/admin/tables', { number: num })
      await fetchTables()
      setAddingTable(false)
      setAddTableNum('')
    } catch {
      setAddTableError('Erro ao criar mesa')
    }
  }

  const addTableModal = addingTable ? (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
      <div className="bg-slate-800 rounded-2xl border border-slate-700 w-full max-w-xs p-5 flex flex-col gap-4 shadow-2xl">
        <div className="text-slate-100 font-semibold text-lg">Nova Mesa</div>

        <div>
          <label className="text-xs text-slate-400 uppercase tracking-wide mb-1.5 block">Número da mesa</label>
          <input
            ref={addTableRef}
            type="text"
            inputMode="numeric"
            pattern="[0-9]*"
            maxLength={2}
            value={addTableNum}
            onChange={(e) => { setAddTableNum(e.target.value.replace(/\D/g, '').slice(0, 2)); setAddTableError('') }}
            onKeyDown={(e) => e.key === 'Enter' && handleAddTable()}
            placeholder="Ex: 12"
            className="w-full bg-slate-700 border border-slate-600 focus:border-emerald-500 rounded-xl px-4 py-3 text-slate-100 text-2xl font-mono font-bold placeholder-slate-600 outline-none text-center"
          />
          {addTableError && <p className="text-rose-400 text-xs mt-1.5">{addTableError}</p>}
        </div>

        <div className="flex gap-2">
          <button
            onClick={() => { setAddingTable(false); setAddTableNum(''); setAddTableError('') }}
            className="flex-1 py-3 rounded-xl border-2 border-slate-600 text-slate-400 text-sm font-medium touch-btn hover:border-slate-500"
          >
            Cancelar
          </button>
          <button
            onClick={handleAddTable}
            disabled={!addTableNum}
            className="flex-1 py-3 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-bold touch-btn disabled:opacity-40"
          >
            Adicionar
          </button>
        </div>
      </div>
    </div>
  ) : null

  const addCard = (compact: boolean) => (
    <button
      onClick={() => { setAddingTable(true); setAddTableNum(''); setAddTableError(''); setTimeout(() => addTableRef.current?.focus(), 50) }}
      className={`
        border-2 border-dashed border-slate-600 rounded-xl flex flex-col items-center justify-center
        touch-btn aspect-square text-slate-500 hover:border-emerald-600 hover:text-emerald-400
        transition-colors duration-150
        ${compact ? 'p-1.5 min-w-[60px]' : 'p-3 min-w-[80px]'}
      `}
    >
      <Plus size={compact ? 20 : 28} />
    </button>
  )

  const topBar = (
    <>
      <div className="flex items-center gap-3 px-4 py-2 bg-slate-800 border-b border-slate-700 shrink-0">
        <button onClick={() => navigate('/venda')} className="text-slate-400 hover:text-slate-200 touch-btn">
          <ArrowLeft size={22} />
        </button>
        <span className="text-emerald-400 font-bold flex-1">Mesa</span>
        <span className="text-slate-400 text-sm">{saleOperator?.name}</span>
      </div>
      {fetchError && (
        <div className="flex items-center gap-2 px-4 py-2 bg-rose-900/80 border-b border-rose-700 shrink-0">
          <span className="text-rose-200 text-xs flex-1">
            ⚠ Falha ao atualizar as mesas — a lista pode estar desatualizada
          </span>
          <button onClick={() => fetchTables()}
            className="px-3 py-1 rounded-lg bg-rose-700 hover:bg-rose-600 text-white text-xs font-bold touch-btn">
            Tentar novamente
          </button>
        </div>
      )}
    </>
  )

  const bottomBar = (
    <div className="flex items-center gap-1 px-3 py-2 bg-slate-800 border-t border-slate-700 shrink-0">
      <button className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm font-medium bg-emerald-700 text-white">
        Mesas
      </button>
      <button onClick={() => navigate('/balcao')} className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm text-slate-400 hover:text-slate-200 touch-btn">
        <ShoppingBag size={16} /><span>Balcão</span>
      </button>
      <button onClick={() => navigate('/delivery')} className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm text-slate-400 hover:text-slate-200 touch-btn">
        <Bike size={16} /><span>Delivery</span>
      </button>
      <div className="flex-1" />
      <button onClick={() => { clearSaleOperator(); navigate('/') }} className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm text-slate-400 hover:text-rose-400 touch-btn">
        <LogOut size={16} /><span>Sair</span>
      </button>
    </div>
  )

  const nameModal = pendingTable ? (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
      <div className="bg-slate-800 rounded-2xl border border-slate-700 w-full max-w-sm p-5 flex flex-col gap-4 shadow-2xl">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-full bg-emerald-700 flex items-center justify-center shrink-0">
            <span className="text-white font-bold text-lg">{pendingTable.number}</span>
          </div>
          <div>
            <div className="text-slate-100 font-semibold">{openAsSubTable ? `Nova ficha na Mesa ${pendingTable.number}` : `Abrir Mesa ${pendingTable.number}`}</div>
            <div className="text-slate-400 text-xs">{openAsSubTable ? 'Ficha separada, com conta própria, no mesmo número' : 'Informe o nome do cliente (opcional)'}</div>
          </div>
        </div>

        <div className={`flex items-center gap-2 bg-slate-700 rounded-xl px-3 py-2.5 border ${linkedCustomer ? 'border-sky-500' : 'border-slate-600'} focus-within:border-emerald-500`}>
          <User size={16} className={linkedCustomer ? 'text-sky-400 shrink-0' : 'text-slate-400 shrink-0'} />
          <input
            ref={nameRef}
            type="text"
            value={nameInput}
            onChange={(e) => { setNameInput(e.target.value); if (linkedCustomer) setLinkedCustomer(null) }}
            onKeyDown={(e) => e.key === 'Enter' && handleConfirmOpen()}
            placeholder="Ex: João, Família Silva..."
            className="flex-1 bg-transparent text-slate-100 placeholder-slate-500 text-sm outline-none"
          />
          {linkedCustomer && <button onClick={() => { setLinkedCustomer(null) }} className="text-sky-400 touch-btn"><X size={14} /></button>}
        </div>
        {features.crm && linkedCustomer && (
          <div className="text-xs text-sky-300 -mt-2 px-1">Cliente cadastrado: {linkedCustomer.name} · {linkedCustomer.visits} visita{linkedCustomer.visits === 1 ? '' : 's'}{linkedCustomer.daysSinceLast != null && `, última há ${linkedCustomer.daysSinceLast}d`}</div>
        )}
        {features.crm && !linkedCustomer && suggestions.length > 0 && (
          <div className="flex flex-col gap-1 -mt-2">
            {suggestions.map((c) => (
              <button key={c.id} onClick={() => pickCustomer(c)} className="flex items-center gap-2 px-3 py-2 rounded-xl bg-sky-900/40 border border-sky-800 text-left touch-btn">
                <span className="text-sm text-sky-100 font-medium flex-1 truncate">{c.name}{c.nickname && <span className="text-sky-400 font-normal"> · {c.nickname}</span>}</span>
                <span className="text-[10px] text-sky-300">{c.visits} visita{c.visits === 1 ? '' : 's'} · {c.phoneFormatted.slice(-4)}</span>
              </button>
            ))}
          </div>
        )}
        {features.crm && !linkedCustomer && nameInput.trim().length >= 2 && (
          quickReg ? (
            <div className="flex flex-col gap-2 -mt-1 bg-slate-700/50 rounded-xl p-2.5 border border-slate-600">
              <div className="text-xs text-slate-400">Cadastrar <span className="text-slate-200 font-medium">{nameInput.trim()}</span> (ganha o cupom de boas-vindas, se houver)</div>
              <div className="flex items-center gap-2">
                <Phone size={14} className="text-slate-400" />
                <input type="tel" inputMode="tel" value={quickPhone} onChange={(e) => setQuickPhone(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && quickRegister()} placeholder="WhatsApp com DDD" className="flex-1 bg-slate-800 rounded-lg px-2 py-1.5 text-slate-100 text-sm outline-none border border-slate-600 focus:border-emerald-500" autoFocus />
                <button onClick={quickRegister} disabled={quickPhone.replace(/\D/g, '').length < 10} className="px-3 py-1.5 rounded-lg bg-emerald-700 text-white text-xs font-bold touch-btn disabled:opacity-40">OK</button>
                <button onClick={() => setQuickReg(false)} className="text-slate-400 touch-btn"><X size={14} /></button>
              </div>
              {quickErr && <div className="text-rose-400 text-xs">{quickErr}</div>}
            </div>
          ) : (
            <button onClick={() => { setQuickReg(true); setQuickErr('') }} className="-mt-2 self-start text-xs text-sky-400 flex items-center gap-1 touch-btn"><UserPlus size={12} /> Cadastrar este cliente</button>
          )
        )}

        {features.guests && (
          <div className="flex flex-col gap-2">
            <div className="text-slate-400 text-xs">Pessoas da mesa (opcional, para dividir a conta)</div>
            {guestNames.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {guestNames.map((g) => (
                  <span key={g} className="flex items-center gap-1 bg-sky-900/50 border border-sky-700 text-sky-200 text-xs px-2.5 py-1 rounded-full">
                    {guestCustomers[g] && <span className="w-1.5 h-1.5 rounded-full bg-sky-400" title="cliente cadastrado" />}
                    {g}
                    <button onClick={() => { setGuestNames((l) => l.filter((x) => x !== g)); setGuestCustomers((m) => { const n = { ...m }; delete n[g]; return n }) }} className="text-sky-400 hover:text-white touch-btn">
                      <X size={12} />
                    </button>
                  </span>
                ))}
              </div>
            )}
            {features.crm ? (
              <div className="flex items-start gap-2">
                <div className="flex-1"><CustomerPicker compact value={guestInput} onChange={setGuestInput} linked={guestLinked} onLink={(c, code) => { setGuestLinked(c); if (code) setWelcomeCode(code) }} placeholder="Nome da pessoa (busca no cadastro)" onEnter={addGuestName} /></div>
                <button onClick={addGuestName} disabled={!guestInput.trim()}
                  className="w-9 h-9 mt-0.5 rounded-lg bg-sky-700 hover:bg-sky-600 text-white touch-btn flex items-center justify-center disabled:opacity-40 shrink-0">
                  <Plus size={16} />
                </button>
              </div>
            ) : (
            <div className="flex items-center gap-2 bg-slate-700 rounded-xl px-3 py-2 border border-slate-600 focus-within:border-sky-500">
              <UserPlus size={16} className="text-slate-400 shrink-0" />
              <input
                type="text"
                value={guestInput}
                maxLength={40}
                onChange={(e) => setGuestInput(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter') addGuestName() }}
                placeholder="Nome da pessoa + Enter"
                className="flex-1 bg-transparent text-slate-100 placeholder-slate-500 text-sm outline-none"
              />
              <button onClick={addGuestName} disabled={!guestInput.trim()}
                className="w-8 h-8 rounded-lg bg-sky-700 hover:bg-sky-600 text-white touch-btn flex items-center justify-center disabled:opacity-40">
                <Plus size={16} />
              </button>
            </div>
            )}
          </div>
        )}

        <div className="flex gap-2">
          <button
            onClick={() => setPendingTable(null)}
            className="flex-1 py-3 rounded-xl border-2 border-slate-600 text-slate-400 text-sm font-medium touch-btn hover:border-slate-500"
          >
            Cancelar
          </button>
          <button
            onClick={handleConfirmOpen}
            className="flex-1 py-3 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-bold touch-btn"
          >
            Abrir Mesa
          </button>
        </div>
      </div>
    </div>
  ) : null

  // Submesas: fichas ativas do número + botão de nova ficha
  const subTablesModal = subTables ? (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
      <div className="bg-slate-800 rounded-2xl border border-slate-700 w-full max-w-sm p-5 flex flex-col gap-3 shadow-2xl">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-full bg-emerald-700 flex items-center justify-center shrink-0"><span className="text-white font-bold text-lg">{subTables.table.number}</span></div>
          <div><div className="text-slate-100 font-semibold">Mesa {subTables.table.number}</div><div className="text-slate-400 text-xs">{subTables.sales.length} ficha{subTables.sales.length === 1 ? '' : 's'} aberta{subTables.sales.length === 1 ? '' : 's'}</div></div>
          <button onClick={() => setSubTables(null)} className="ml-auto text-slate-400 touch-btn"><X size={18} /></button>
        </div>
        <div className="flex flex-col gap-2 max-h-72 overflow-y-auto">
          {subTables.sales.map((s, i) => (
            <button key={s.id} onClick={() => { setSubTables(null); navigate(s.status === 'awaiting_payment' ? `/pagamento/${s.id}` : `/comanda/${s.id}`) }}
              className="flex items-center gap-3 px-3 py-2.5 rounded-xl bg-slate-700 hover:bg-slate-600 text-left touch-btn">
              <Layers size={16} className="text-emerald-400 shrink-0" />
              <div className="flex-1 min-w-0">
                <div className="text-sm text-slate-100 font-medium truncate">{s.customerName || `Ficha ${i + 1}`}</div>
                <div className="text-xs text-slate-400">{s.items.filter((it) => !it.cancelled).length} iten{s.items.filter((it) => !it.cancelled).length === 1 ? '' : 's'} · {s.total.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}{s.status === 'awaiting_payment' ? ' · conta pedida' : ''}</div>
              </div>
            </button>
          ))}
        </div>
        <button onClick={() => openNameModal(subTables.table, true)} className="w-full py-3 rounded-xl border-2 border-dashed border-emerald-600 text-emerald-300 text-sm font-semibold touch-btn flex items-center justify-center gap-2"><Plus size={16} /> Nova ficha nesta mesa</button>
      </div>
    </div>
  ) : null

  const welcomeModal = welcomeCode ? (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
      <div className="bg-slate-800 rounded-2xl border border-emerald-700 w-full max-w-xs p-5 flex flex-col gap-3 shadow-2xl text-center">
        <div className="text-xs uppercase text-emerald-300">Cupom de boas-vindas</div>
        <div className="font-mono text-3xl font-bold text-white tracking-widest">{welcomeCode}</div>
        <div className="text-xs text-slate-400">Avise o cliente: ele pode usar agora mesmo, dizendo o código ao lançar o item.</div>
        <button onClick={() => setWelcomeCode(null)} className="w-full py-2.5 rounded-xl bg-emerald-600 text-white font-bold touch-btn">OK</button>
      </div>
    </div>
  ) : null

  const activeTables = tables.filter((t) => t.status !== 'free')

  const mesaGrid = (cols: string, source: typeof tables) => (
    <>
      {isLoading ? (
        <div className="text-slate-500 text-sm animate-pulse">Carregando mesas...</div>
      ) : (
        <div className={`grid ${cols} gap-2`}>
          {source.map((t) => (
            <MesaCard key={t.id} table={t} onClick={() => handleSelectMesa(t.number)} />
          ))}
          {addCard(false)}
        </div>
      )}
      {busyMsg && <div className="text-amber-400 text-sm font-medium mt-2">{busyMsg}</div>}
    </>
  )

  // ── POS portrait layout ───────────────────────────────────
  if (isPOS) {
    return (
      <div className="h-full flex flex-col bg-slate-900">
        {nameModal}
        {addTableModal}
        {subTablesModal}
        {welcomeModal}
        {topBar}

        {/* Compact number input row */}
        <div className="px-3 pt-2 pb-1 shrink-0 flex items-center gap-2">
          <input
            type="text"
            inputMode="numeric"
            pattern="[0-9]*"
            maxLength={2}
            value={inputNum}
            onChange={(e) => setInputNum(e.target.value.replace(/\D/g, '').slice(0, 2))}
            onKeyDown={(e) => e.key === 'Enter' && handleOk()}
            placeholder="Nº mesa"
            className="flex-1 bg-slate-800 border border-slate-700 rounded-xl px-4 py-2 text-slate-100 text-lg font-mono font-bold placeholder-slate-600 outline-none focus:border-emerald-500"
          />
          <button
            onClick={handleOk}
            disabled={!inputNum}
            className="px-4 py-2 rounded-xl bg-emerald-600 text-white font-bold text-sm touch-btn disabled:opacity-40 shrink-0"
          >
            Ir
          </button>
        </div>

        {/* All tables — scrollable grid */}
        <div className="flex-1 overflow-y-auto px-3 pb-2 pt-1">
          {isLoading ? (
            <div className="text-slate-500 text-sm animate-pulse py-4 text-center">Carregando mesas...</div>
          ) : tables.length === 0 ? (
            <div className="text-slate-600 text-sm text-center py-4">Nenhuma mesa</div>
          ) : (
            <div className="grid grid-cols-4 gap-2">
              {tables.map((t) => (
                <MesaCard key={t.id} table={t} onClick={() => handleSelectMesa(t.number)} compact />
              ))}
              {addCard(true)}
            </div>
          )}
          {busyMsg && <div className="text-amber-400 text-sm font-medium mt-2 text-center">{busyMsg}</div>}
        </div>

        {bottomBar}
      </div>
    )
  }

  // ── Tablet landscape layout ───────────────────────────────
  return (
    <div className="h-full flex flex-col bg-slate-900">
      {nameModal}
      {addTableModal}
      {subTablesModal}
      {welcomeModal}
      {topBar}

      <div className="flex-1 flex min-h-0">
        {/* Left — all mesas */}
        <div className="flex-1 flex flex-col p-3 gap-3 overflow-y-auto">
          {mesaGrid('grid-cols-5', tables)}
        </div>

        {/* Right — keypad */}
        <div className="w-64 flex flex-col p-3 border-l border-slate-700 shrink-0 gap-3">
          <div className="bg-slate-800 rounded-xl px-4 py-3 text-right">
            <div className="text-xs text-slate-500 mb-1">Informe mesa</div>
            <div className="text-4xl font-mono font-bold text-slate-100 min-h-[2.5rem]">
              {inputNum || <span className="text-slate-700">_</span>}
            </div>
          </div>
          <NumericKeypad value={inputNum} onChange={setInputNum} maxLength={2} onConfirm={handleOk} />
        </div>
      </div>

      {bottomBar}
    </div>
  )
}
