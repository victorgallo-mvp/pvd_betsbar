import { useEffect, useState, useCallback } from 'react'
import { useNavigate } from 'react-router-dom'
import { ArrowLeft, Plus, Search, Phone, MessageCircle, Send, SkipForward, Users, Mail, Settings2, RefreshCw, Trash2, Pencil, Ticket } from 'lucide-react'
import type { CustomerDTO, CustomerMessageDTO, CouponDTO, PromoRuleDTO } from '@pdv/shared'
import { api } from '../lib/api'
import { useAuth } from '../stores/useAuth'

function fmtBRL(n: number) { return n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }) }
const fmtDate = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString('pt-BR') : '—')

function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  return (
    <div className="fixed inset-0 bg-black/70 flex items-center justify-center z-50 p-4">
      <div className="bg-slate-800 rounded-2xl w-full max-w-md border border-slate-700 shadow-2xl flex flex-col max-h-[90vh]">
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-700 shrink-0">
          <span className="font-bold text-slate-100">{title}</span>
          <button onClick={onClose} className="text-slate-400 hover:text-slate-200 touch-btn text-xl leading-none">×</button>
        </div>
        <div className="overflow-y-auto p-5 flex flex-col gap-4">{children}</div>
      </div>
    </div>
  )
}
const Field = ({ label, children }: { label: string; children: React.ReactNode }) => (
  <div className="flex flex-col gap-1.5"><label className="text-xs text-slate-400 font-semibold uppercase tracking-wide">{label}</label>{children}</div>
)
const inputCls = 'bg-slate-700 border border-slate-600 rounded-xl px-4 py-2.5 text-slate-100 placeholder-slate-500 text-sm focus:outline-none focus:border-emerald-500 user-select-text'

// ─── Formulário de cliente (novo / editar) ────────────────────
export function CustomerForm({ initial, onSaved, onClose }: { initial?: CustomerDTO | null; onSaved: (c: CustomerDTO & { welcome?: { coupon: CouponDTO } | null }) => void; onClose: () => void }) {
  const [form, setForm] = useState({ name: initial?.name ?? '', phone: initial?.phoneFormatted ?? '', nickname: initial?.nickname ?? '', notes: initial?.notes ?? '', birthday: initial?.birthday ?? '', consentPromo: initial?.consentPromo ?? true })
  const [err, setErr] = useState(''); const [busy, setBusy] = useState(false)
  const save = async () => {
    setErr(''); setBusy(true)
    try {
      const body = { ...form, nickname: form.nickname || null, notes: form.notes || null, birthday: form.birthday || null }
      const c = initial ? await api.patch<CustomerDTO>(`/customers/${initial.id}`, body) : await api.post<CustomerDTO & { welcome?: { coupon: CouponDTO } | null }>('/customers', body)
      onSaved(c)
    } catch (e) { setErr((e as Error).message) } finally { setBusy(false) }
  }
  return (
    <Modal title={initial ? 'Editar cliente' : 'Novo cliente'} onClose={onClose}>
      <Field label="Nome"><input className={inputCls} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Nome e sobrenome" autoFocus /></Field>
      <Field label="WhatsApp (DDD + número)"><input className={inputCls} inputMode="tel" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} placeholder="(11) 99999-0000" /></Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Apelido"><input className={inputCls} value={form.nickname} onChange={(e) => setForm({ ...form, nickname: e.target.value })} placeholder="Como chamam" /></Field>
        <Field label="Aniversário"><input className={inputCls} type="date" value={form.birthday} onChange={(e) => setForm({ ...form, birthday: e.target.value })} /></Field>
      </div>
      <Field label="Observações"><input className={inputCls} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} placeholder="Preferências, alergias..." /></Field>
      <label className="flex items-start gap-2 text-sm text-slate-300 cursor-pointer">
        <input type="checkbox" checked={form.consentPromo} onChange={(e) => setForm({ ...form, consentPromo: e.target.checked })} className="accent-emerald-500 mt-0.5" />
        <span>Aceita receber promoções e mensagens pelo WhatsApp <span className="text-slate-500">(perguntar ao cliente; pode desligar depois)</span></span>
      </label>
      {err && <p className="text-rose-400 text-xs">{err}</p>}
      <button onClick={save} disabled={busy || form.name.trim().length < 2 || form.phone.replace(/\D/g, '').length < 10}
        className="w-full py-3 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold touch-btn disabled:opacity-40">{initial ? 'Salvar' : 'Cadastrar'}</button>
    </Modal>
  )
}

// ─── Detalhe do cliente ───────────────────────────────────────
interface Detail extends CustomerDTO {
  recentSales: { id: string; tableNumber: number | null; openedAt: string; closedAt: string | null; total: number; items: { name: string; qty: number; unitPrice: number }[] }[]
  coupons: CouponDTO[]
  messages: CustomerMessageDTO[]
}

function CustomerDetail({ id, rules, onClose, onChanged }: { id: string; rules: PromoRuleDTO[]; onClose: () => void; onChanged: () => void }) {
  const [c, setC] = useState<Detail | null>(null)
  const [editing, setEditing] = useState(false)
  const [msgOpen, setMsgOpen] = useState(false)
  const [msgBody, setMsgBody] = useState('')
  const [msgRule, setMsgRule] = useState('')
  const [confirmDel, setConfirmDel] = useState(false)
  const [err, setErr] = useState('')
  const load = useCallback(() => api.get<Detail>(`/customers/${id}`).then(setC).catch((e) => setErr((e as Error).message)), [id])
  useEffect(() => { load() }, [load])

  const sendMsg = async () => {
    try {
      const m = await api.post<CustomerMessageDTO>(`/customers/${id}/messages`, { body: msgBody, ruleId: msgRule || null })
      window.open(m.waLink, '_blank')
      await api.post(`/crm/messages/${m.id}/send`, {})
      setMsgOpen(false); setMsgBody(''); load()
    } catch (e) { setErr((e as Error).message) }
  }
  const remove = async () => { await api.delete(`/customers/${id}`); onChanged(); onClose() }

  if (!c) return <Modal title="Cliente" onClose={onClose}><p className="text-slate-400 text-sm">{err || 'Carregando...'}</p></Modal>
  const manualRules = rules.filter((r) => r.active)
  return (
    <Modal title={c.name} onClose={onClose}>
      <div className="flex items-center gap-3 text-sm">
        <a href={`https://wa.me/${c.phone}`} target="_blank" rel="noreferrer" className="flex items-center gap-1.5 text-emerald-400 font-medium"><Phone size={14} /> {c.phoneFormatted}</a>
        {c.nickname && <span className="text-slate-400">"{c.nickname}"</span>}
        <span className={`ml-auto text-xs px-2 py-0.5 rounded-full ${c.consentPromo ? 'bg-emerald-900 text-emerald-300' : 'bg-slate-700 text-slate-400'}`}>{c.consentPromo ? 'aceita mensagens' : 'sem consentimento'}</span>
      </div>
      <div className="grid grid-cols-4 gap-2 text-center">
        {[['Visitas', String(c.visits)], ['Gasto', fmtBRL(c.totalSpent)], ['Última', c.daysSinceLast == null ? '—' : `${c.daysSinceLast}d`], ['Intervalo', c.avgIntervalDays == null ? '—' : `${c.avgIntervalDays}d`]].map(([l, v]) => (
          <div key={l} className="bg-slate-700/60 rounded-xl py-2"><div className="text-[10px] uppercase text-slate-500">{l}</div><div className="text-slate-100 font-bold text-sm">{v}</div></div>
        ))}
      </div>
      {c.notes && <p className="text-slate-400 text-xs">{c.notes}</p>}
      {c.topItems && c.topItems.length > 0 && (
        <div><div className="text-xs uppercase text-slate-500 font-semibold mb-1">Itens campeões</div>
          <div className="flex flex-wrap gap-1.5">{c.topItems.map((t) => <span key={t.productId} className="text-xs bg-slate-700 text-slate-200 px-2 py-1 rounded-full">{t.qty}× {t.name}</span>)}</div></div>
      )}
      <div className="flex gap-2">
        <button onClick={() => { setMsgBody(''); setMsgRule(''); setMsgOpen(true) }} className="flex-1 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-600 text-white text-sm font-semibold touch-btn flex items-center justify-center gap-1.5"><MessageCircle size={14} /> Mensagem</button>
        <button onClick={() => setEditing(true)} className="py-2 px-3 rounded-xl bg-slate-700 text-slate-200 text-sm touch-btn"><Pencil size={14} /></button>
        <button onClick={() => setConfirmDel(true)} className="py-2 px-3 rounded-xl bg-slate-700 text-rose-400 text-sm touch-btn"><Trash2 size={14} /></button>
      </div>
      {c.coupons.length > 0 && (
        <div><div className="text-xs uppercase text-slate-500 font-semibold mb-1">Cupons</div>
          {c.coupons.slice(0, 6).map((cp) => (
            <div key={cp.id} className="flex items-center gap-2 text-xs py-1 border-b border-slate-700/60">
              <Ticket size={12} className="text-sky-400" /><span className="font-mono font-bold text-slate-100">{cp.code}</span><span className="text-slate-400 flex-1 truncate">{cp.ruleName}</span>
              <span className={`px-1.5 rounded ${cp.status === 'active' ? 'bg-emerald-900 text-emerald-300' : 'bg-slate-700 text-slate-400'}`}>{cp.status === 'active' ? `vale até ${fmtDate(cp.expiresAt)}` : cp.status === 'used' ? 'usado' : cp.status}</span>
            </div>
          ))}</div>
      )}
      {c.messages.length > 0 && (
        <div><div className="text-xs uppercase text-slate-500 font-semibold mb-1">Mensagens</div>
          {c.messages.slice(0, 5).map((m) => (
            <div key={m.id} className="text-xs py-1 border-b border-slate-700/60"><span className="text-slate-500">{fmtDate(m.sentAt ?? m.scheduledAt)} · {m.campaign} · {m.status}</span><div className="text-slate-300 truncate">{m.body}</div></div>
          ))}</div>
      )}
      <div><div className="text-xs uppercase text-slate-500 font-semibold mb-1">Últimas visitas</div>
        {c.recentSales.length === 0 && <p className="text-slate-500 text-xs">Nenhuma ficha paga ainda.</p>}
        {c.recentSales.slice(0, 8).map((s) => (
          <div key={s.id} className="text-xs py-1.5 border-b border-slate-700/60">
            <div className="flex justify-between text-slate-300"><span>{fmtDate(s.closedAt)} · mesa {s.tableNumber ?? '—'}</span><span className="font-semibold">{fmtBRL(s.total)}</span></div>
            <div className="text-slate-500 truncate">{s.items.map((i) => `${i.qty}× ${i.name.trim()}`).join(', ')}</div>
          </div>
        ))}</div>
      {err && <p className="text-rose-400 text-xs">{err}</p>}
      {editing && <CustomerForm initial={c} onSaved={() => { setEditing(false); load(); onChanged() }} onClose={() => setEditing(false)} />}
      {msgOpen && (
        <Modal title="Enviar mensagem" onClose={() => setMsgOpen(false)}>
          <Field label="Cupom junto (opcional)">
            <select className={inputCls} value={msgRule} onChange={(e) => setMsgRule(e.target.value)}>
              <option value="">Sem cupom</option>
              {manualRules.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
            </select>
          </Field>
          <Field label="Texto ({nome} {item} {cupom} {validade} são preenchidos)">
            <textarea className={inputCls + ' min-h-[100px]'} value={msgBody} onChange={(e) => setMsgBody(e.target.value)} placeholder="Oi {nome}! Sentimos sua falta no Bet's. Mostre o código {cupom} ao garçom e ganhe {item}." />
          </Field>
          <p className="text-slate-500 text-xs">Abre o WhatsApp com o texto pronto e registra o envio aqui.</p>
          <button onClick={sendMsg} disabled={!msgBody.trim()} className="w-full py-3 rounded-xl bg-emerald-600 text-white font-bold touch-btn disabled:opacity-40 flex items-center justify-center gap-2"><Send size={16} /> Abrir WhatsApp</button>
        </Modal>
      )}
      {confirmDel && (
        <Modal title="Remover cliente" onClose={() => setConfirmDel(false)}>
          <p className="text-slate-300 text-sm">Remove nome e telefone (LGPD). As fichas antigas ficam, sem identificação. Cupons ativos são cancelados.</p>
          <div className="flex gap-3"><button onClick={() => setConfirmDel(false)} className="flex-1 py-3 rounded-xl bg-slate-700 text-slate-300 touch-btn">Voltar</button><button onClick={remove} className="flex-1 py-3 rounded-xl bg-rose-700 text-white font-bold touch-btn">Remover</button></div>
        </Modal>
      )}
    </Modal>
  )
}

// ─── Aba Clientes ─────────────────────────────────────────────
function ClientesTab({ rules }: { rules: PromoRuleDTO[] }) {
  const [q, setQ] = useState('')
  const [items, setItems] = useState<CustomerDTO[]>([])
  const [adding, setAdding] = useState(false)
  const [open, setOpen] = useState<string | null>(null)
  const [welcome, setWelcome] = useState<{ name: string; code: string | null; expiresAt: string | null } | null>(null)
  const load = useCallback(() => api.get<CustomerDTO[]>(`/customers?q=${encodeURIComponent(q)}&limit=200`).then(setItems).catch(() => setItems([])), [q])
  useEffect(() => { const t = setTimeout(load, 250); return () => clearTimeout(t) }, [load])
  return (
    <div className="flex flex-col h-full">
      <div className="flex gap-2 p-3 shrink-0">
        <div className="flex-1 flex items-center gap-2 bg-slate-800 border border-slate-700 rounded-xl px-3"><Search size={16} className="text-slate-500" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Nome, apelido ou telefone" className="flex-1 bg-transparent py-2 text-slate-100 placeholder-slate-500 text-sm outline-none user-select-text" /></div>
        <button onClick={() => setAdding(true)} className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-600 text-white text-sm font-medium touch-btn"><Plus size={16} /> Novo</button>
      </div>
      <div className="flex-1 overflow-y-auto">
        {items.length === 0 && <p className="text-slate-500 text-sm text-center py-8">{q ? 'Nenhum cliente encontrado' : 'Nenhum cliente cadastrado ainda'}</p>}
        {items.map((c) => (
          <button key={c.id} onClick={() => setOpen(c.id)} className="w-full text-left flex items-center gap-3 px-4 py-2.5 border-b border-slate-800 hover:bg-slate-800/60 touch-btn">
            <div className="w-9 h-9 rounded-full bg-sky-900 text-sky-200 flex items-center justify-center font-bold text-sm shrink-0">{c.name.slice(0, 1).toUpperCase()}</div>
            <div className="flex-1 min-w-0">
              <div className="text-sm font-medium text-slate-200 truncate">{c.name}{c.nickname && <span className="text-slate-500 font-normal"> · {c.nickname}</span>}</div>
              <div className="text-xs text-slate-500">{c.phoneFormatted} · {c.visits} visita{c.visits === 1 ? '' : 's'}{c.daysSinceLast != null && ` · há ${c.daysSinceLast}d`}</div>
            </div>
            <span className="text-emerald-400 font-semibold text-sm shrink-0">{fmtBRL(c.totalSpent)}</span>
          </button>
        ))}
      </div>
      {adding && <CustomerForm onSaved={(c) => { setAdding(false); load(); const cp = c.welcome?.coupon; setWelcome({ name: c.name, code: cp?.code ?? null, expiresAt: cp?.expiresAt ?? null }) }} onClose={() => setAdding(false)} />}
      {welcome && (
        <Modal title="Cliente cadastrado" onClose={() => setWelcome(null)}>
          <p className="text-slate-200 text-sm"><span className="font-semibold">{welcome.name}</span> cadastrado.</p>
          {welcome.code ? (
            <div className="bg-emerald-900/40 border border-emerald-700 rounded-xl p-4 text-center">
              <div className="text-xs uppercase text-emerald-300 mb-1">Cupom de boas-vindas</div>
              <div className="font-mono text-3xl font-bold text-white tracking-widest">{welcome.code}</div>
              <div className="text-xs text-emerald-200 mt-1">vale até {fmtDate(welcome.expiresAt)} · a mensagem ficou pendente na aba Mensagens</div>
            </div>
          ) : <p className="text-slate-500 text-xs">Sem cupom de boas-vindas: crie uma regra com gatilho "No primeiro cadastro" em Promoções.</p>}
          <button onClick={() => setWelcome(null)} className="w-full py-3 rounded-xl bg-emerald-600 text-white font-bold touch-btn">OK</button>
        </Modal>
      )}
      {open && <CustomerDetail id={open} rules={rules} onClose={() => setOpen(null)} onChanged={load} />}
    </div>
  )
}

// ─── Aba Mensagens ────────────────────────────────────────────
function MensagensTab() {
  const [items, setItems] = useState<CustomerMessageDTO[]>([])
  const [filter, setFilter] = useState<'pending' | 'sent' | 'all'>('pending')
  const [busy, setBusy] = useState(false)
  const [info, setInfo] = useState('')
  const load = useCallback(() => api.get<CustomerMessageDTO[]>(`/crm/messages${filter === 'all' ? '' : `?status=${filter}`}`).then(setItems).catch(() => setItems([])), [filter])
  useEffect(() => { load() }, [load])
  const send = async (m: CustomerMessageDTO) => { window.open(m.waLink, '_blank'); await api.post(`/crm/messages/${m.id}/send`, {}); load() }
  const skip = async (m: CustomerMessageDTO) => { await api.post(`/crm/messages/${m.id}/skip`, {}); load() }
  const runWinback = async () => { setBusy(true); try { const r = await api.post<{ created: number; checked: number }>('/crm/winback/run', {}); setInfo(`${r.created} mensagem(ns) nova(s) de ${r.checked} cliente(s) com consentimento`); load() } finally { setBusy(false) } }
  return (
    <div className="flex flex-col h-full">
      <div className="flex items-center gap-2 p-3 shrink-0">
        {(['pending', 'sent', 'all'] as const).map((f) => (
          <button key={f} onClick={() => setFilter(f)} className={`px-3 py-1.5 rounded-lg text-xs font-semibold touch-btn ${filter === f ? 'bg-emerald-700 text-white' : 'bg-slate-800 text-slate-400'}`}>{f === 'pending' ? 'Pendentes' : f === 'sent' ? 'Enviadas' : 'Todas'}</button>
        ))}
        <div className="flex-1" />
        <button onClick={runWinback} disabled={busy} className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-700 text-slate-200 text-xs touch-btn disabled:opacity-50"><RefreshCw size={14} className={busy ? 'animate-spin' : ''} /> Buscar sumidos agora</button>
      </div>
      {info && <p className="text-xs text-emerald-400 px-4 pb-2">{info}</p>}
      <div className="flex-1 overflow-y-auto">
        {items.length === 0 && <p className="text-slate-500 text-sm text-center py-8">{filter === 'pending' ? 'Nenhuma mensagem pendente. A rotina das 10h gera as de clientes sumidos.' : 'Nada por aqui'}</p>}
        {items.map((m) => (
          <div key={m.id} className="px-4 py-3 border-b border-slate-800">
            <div className="flex items-center gap-2 text-sm">
              <span className="font-medium text-slate-200">{m.customerName}</span>
              <span className={`text-[10px] px-1.5 rounded ${m.campaign === 'winback' ? 'bg-amber-900 text-amber-300' : m.campaign === 'welcome' ? 'bg-sky-900 text-sky-300' : 'bg-slate-700 text-slate-300'}`}>{m.campaign === 'winback' ? 'sumido' : m.campaign === 'welcome' ? 'boas-vindas' : 'avulsa'}</span>
              {m.couponCode && <span className="font-mono text-xs text-emerald-300">{m.couponCode}</span>}
              <span className="ml-auto text-xs text-slate-500">{m.status === 'sent' ? `enviada ${fmtDate(m.sentAt)}` : m.status === 'pending' ? 'pendente' : m.status}</span>
            </div>
            <p className="text-slate-400 text-xs mt-1">{m.body}</p>
            {m.status === 'pending' && (
              <div className="flex gap-2 mt-2">
                <button onClick={() => send(m)} className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-700 text-white text-xs font-semibold touch-btn"><Send size={12} /> Abrir WhatsApp e marcar enviada</button>
                <button onClick={() => skip(m)} className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-700 text-slate-300 text-xs touch-btn"><SkipForward size={12} /> Pular</button>
              </div>
            )}
            {m.status === 'failed' && <p className="text-rose-400 text-xs mt-1">falhou: {m.error}</p>}
          </div>
        ))}
      </div>
    </div>
  )
}

// ─── Aba Visão geral + configurações ──────────────────────────
interface Segments { total: number; withConsent: number; neverVisited: number; inactive: number; regulars: number; newLast30: number; topSpenders: { id: string; name: string; totalSpent: number; visits: number }[] }
interface Winback { enabled: boolean; factor: number; minDays: number; singleVisitDays: number; cooldownDays: number; template: string }

function VisaoTab({ isAdmin }: { isAdmin: boolean }) {
  const [seg, setSeg] = useState<Segments | null>(null)
  const [cfg, setCfg] = useState<Winback | null>(null)
  const [webhook, setWebhook] = useState(false)
  const [saved, setSaved] = useState(false)
  useEffect(() => {
    api.get<Segments>('/crm/segments').then(setSeg).catch(() => null)
    api.get<{ winback: Winback; webhook: boolean }>('/crm/settings').then((r) => { setCfg(r.winback); setWebhook(r.webhook) }).catch(() => null)
  }, [])
  const save = async () => { if (!cfg) return; await api.patch('/crm/settings', cfg); setSaved(true); setTimeout(() => setSaved(false), 2000) }
  return (
    <div className="h-full overflow-y-auto p-4 flex flex-col gap-4">
      {seg && (
        <div className="grid grid-cols-3 gap-2">
          {[['Cadastrados', seg.total], ['Aceitam msg', seg.withConsent], ['Novos 30d', seg.newLast30], ['Frequentes', seg.regulars], ['Sumidos', seg.inactive], ['Sem visita', seg.neverVisited]].map(([l, v]) => (
            <div key={String(l)} className="bg-slate-800 rounded-xl p-3 text-center"><div className="text-2xl font-bold text-slate-100">{v}</div><div className="text-[10px] uppercase text-slate-500">{l}</div></div>
          ))}
        </div>
      )}
      {seg && seg.topSpenders.length > 0 && (
        <div className="bg-slate-800 rounded-xl p-3">
          <div className="text-xs uppercase text-slate-500 font-semibold mb-2">Quem mais gasta</div>
          {seg.topSpenders.map((c, i) => <div key={c.id} className="flex justify-between text-sm py-1 border-b border-slate-700/50 last:border-0"><span className="text-slate-300">{i + 1}. {c.name} <span className="text-slate-500 text-xs">{c.visits} visitas</span></span><span className="text-emerald-400 font-semibold">{fmtBRL(c.totalSpent)}</span></div>)}
        </div>
      )}
      {cfg && (
        <div className="bg-slate-800 rounded-xl p-3 flex flex-col gap-3">
          <div className="flex items-center gap-2 text-xs uppercase text-slate-500 font-semibold"><Settings2 size={14} /> Mensagem automática para cliente sumido</div>
          <p className="text-slate-400 text-xs">Todo dia às 10h o sistema procura quem passou do tempo normal dele sem vir: <b>{cfg.factor}×</b> o intervalo médio entre visitas, nunca menos de <b>{cfg.minDays}</b> dias. Quem veio uma vez só entra após <b>{cfg.singleVisitDays}</b> dias. Gera cupom da regra "Cliente sumido" (se existir) e deixa a mensagem pendente{webhook ? ' e envia pelo webhook configurado' : ' para você enviar pelo WhatsApp com um toque'}.</p>
          <label className="flex items-center gap-2 text-sm text-slate-300"><input type="checkbox" checked={cfg.enabled} disabled={!isAdmin} onChange={(e) => setCfg({ ...cfg, enabled: e.target.checked })} className="accent-emerald-500" /> Ligado</label>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Multiplicador do intervalo"><input className={inputCls} type="number" step="0.5" disabled={!isAdmin} value={cfg.factor} onChange={(e) => setCfg({ ...cfg, factor: Number(e.target.value) })} /></Field>
            <Field label="Mínimo de dias"><input className={inputCls} type="number" disabled={!isAdmin} value={cfg.minDays} onChange={(e) => setCfg({ ...cfg, minDays: Number(e.target.value) })} /></Field>
            <Field label="Uma visita só: após (dias)"><input className={inputCls} type="number" disabled={!isAdmin} value={cfg.singleVisitDays} onChange={(e) => setCfg({ ...cfg, singleVisitDays: Number(e.target.value) })} /></Field>
            <Field label="Não repetir antes de (dias)"><input className={inputCls} type="number" disabled={!isAdmin} value={cfg.cooldownDays} onChange={(e) => setCfg({ ...cfg, cooldownDays: Number(e.target.value) })} /></Field>
          </div>
          <Field label="Texto padrão ({nome} {item} {cupom} {validade} {dias})"><textarea className={inputCls + ' min-h-[80px]'} disabled={!isAdmin} value={cfg.template} onChange={(e) => setCfg({ ...cfg, template: e.target.value })} /></Field>
          {isAdmin && <button onClick={save} className="py-2.5 rounded-xl bg-emerald-600 text-white font-bold text-sm touch-btn">{saved ? 'Salvo ✓' : 'Salvar'}</button>}
        </div>
      )}
    </div>
  )
}

// ─── Página ───────────────────────────────────────────────────
type Tab = 'clientes' | 'mensagens' | 'visao'
export default function Crm() {
  const navigate = useNavigate()
  const { user } = useAuth()
  const [tab, setTab] = useState<Tab>('clientes')
  const [rules, setRules] = useState<PromoRuleDTO[]>([])
  const [pendingCount, setPendingCount] = useState(0)
  useEffect(() => {
    api.get<PromoRuleDTO[]>('/promos/rules').then(setRules).catch(() => setRules([]))
    api.get<CustomerMessageDTO[]>('/crm/messages?status=pending').then((m) => setPendingCount(m.length)).catch(() => null)
  }, [tab])
  const TABS: { id: Tab; label: string; icon: typeof Users; badge?: number }[] = [
    { id: 'clientes', label: 'Clientes', icon: Users },
    { id: 'mensagens', label: 'Mensagens', icon: Mail, badge: pendingCount },
    { id: 'visao', label: 'Visão geral', icon: Settings2 },
  ]
  return (
    <div className="h-full flex flex-col bg-slate-900">
      <div className="flex items-center gap-3 px-4 py-3 bg-slate-800 border-b border-slate-700 shrink-0">
        <button onClick={() => navigate('/')} className="text-slate-400 hover:text-slate-200 touch-btn"><ArrowLeft size={22} /></button>
        <span className="text-slate-200 font-medium flex-1">Clientes</span>
      </div>
      <div className="flex bg-slate-800 border-b border-slate-700 shrink-0">
        {TABS.map(({ id, label, icon: Icon, badge }) => (
          <button key={id} onClick={() => setTab(id)} className={`flex-1 flex flex-col items-center gap-1 py-2.5 text-xs font-medium touch-btn relative ${tab === id ? 'text-emerald-400 border-b-2 border-emerald-400' : 'text-slate-500 hover:text-slate-300'}`}>
            <Icon size={18} />{label}
            {!!badge && <span className="absolute top-1 right-[25%] bg-amber-500 text-black text-[9px] font-bold px-1.5 rounded-full">{badge}</span>}
          </button>
        ))}
      </div>
      <div className="flex-1 min-h-0">
        {tab === 'clientes' && <ClientesTab rules={rules} />}
        {tab === 'mensagens' && <MensagensTab />}
        {tab === 'visao' && <VisaoTab isAdmin={user?.role === 'admin'} />}
      </div>
    </div>
  )
}
