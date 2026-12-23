import { useEffect, useState, useCallback } from 'react'
import { useNavigate } from 'react-router-dom'
import { ArrowLeft, Plus, Ticket, Bell, Tag, Copy, Ban, Pencil } from 'lucide-react'
import type { PromoRuleDTO, CouponDTO, CategoryDTO, ProductDTO, PromoType, PromoTrigger } from '@pdv/shared'
import { PROMO_TYPE_LABEL, PROMO_TRIGGER_LABEL } from '@pdv/shared'
import { api } from '../lib/api'

const fmtDate = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString('pt-BR') : '—')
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

function describe(r: PromoRuleDTO) {
  const what = r.type === 'percent' ? `${r.value}% de desconto` : r.type === 'amount' ? `R$ ${r.value} de desconto` : r.type === 'fixed_price' ? `por R$ ${r.value}` : 'a preço de custo'
  const on = r.productName ? `em ${r.productName.trim()}` : r.categoryName ? `em ${r.categoryName.trim()}` : 'em qualquer item'
  return `${what} ${on}`
}

// ─── Regras ───────────────────────────────────────────────────
function RegrasTab({ products, categories }: { products: ProductDTO[]; categories: CategoryDTO[] }) {
  const [rules, setRules] = useState<PromoRuleDTO[]>([])
  const [editing, setEditing] = useState<PromoRuleDTO | null | 'new'>(null)
  const [gen, setGen] = useState<{ rule: PromoRuleDTO; count: string; result: CouponDTO[] | null } | null>(null)
  const [err, setErr] = useState('')
  const empty = { name: '', type: 'percent' as PromoType, value: '', scope: 'all' as 'all' | 'product' | 'category', productId: '', categoryId: '', trigger: 'manual' as PromoTrigger, validDays: '30', maxUses: '1', messageTemplate: '', active: true }
  const [form, setForm] = useState(empty)
  const load = useCallback(() => api.get<PromoRuleDTO[]>('/promos/rules').then(setRules).catch(() => setRules([])), [])
  useEffect(() => { load() }, [load])
  const openNew = () => { setForm(empty); setErr(''); setEditing('new') }
  const openEdit = (r: PromoRuleDTO) => { setForm({ name: r.name, type: r.type, value: r.value == null ? '' : String(r.value), scope: r.productId ? 'product' : r.categoryId ? 'category' : 'all', productId: r.productId ?? '', categoryId: r.categoryId ?? '', trigger: r.trigger, validDays: String(r.validDays), maxUses: String(r.maxUses), messageTemplate: r.messageTemplate ?? '', active: r.active }); setErr(''); setEditing(r) }
  const save = async () => {
    setErr('')
    const body = {
      name: form.name, type: form.type, value: form.type === 'cost_price' ? null : Number(form.value),
      productId: form.scope === 'product' ? form.productId || null : null, categoryId: form.scope === 'category' ? form.categoryId || null : null,
      trigger: form.trigger, validDays: Number(form.validDays) || 30, maxUses: Number(form.maxUses) || 1, messageTemplate: form.messageTemplate || null, active: form.active,
    }
    try {
      if (editing === 'new') await api.post('/promos/rules', body); else if (editing) await api.patch(`/promos/rules/${editing.id}`, body)
      setEditing(null); load()
    } catch (e) { setErr((e as Error).message) }
  }
  const toggle = async (r: PromoRuleDTO) => { await api.patch(`/promos/rules/${r.id}`, { active: !r.active }); load() }
  const generate = async () => {
    if (!gen) return
    const result = await api.post<CouponDTO[]>(`/promos/rules/${gen.rule.id}/coupons`, { count: Number(gen.count) || 1 })
    setGen({ ...gen, result }); load()
  }
  return (
    <div className="flex flex-col h-full">
      <div className="flex justify-between items-center p-3 shrink-0">
        <p className="text-xs text-slate-500 max-w-md">Uma regra diz o que o cupom faz. Cupons são códigos gerados a partir dela: manualmente, no primeiro cadastro do cliente, ou pela rotina de cliente sumido.</p>
        <button onClick={openNew} className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-600 text-white text-sm font-medium touch-btn shrink-0"><Plus size={16} /> Nova regra</button>
      </div>
      <div className="flex-1 overflow-y-auto">
        {rules.length === 0 && <p className="text-slate-500 text-sm text-center py-8">Nenhuma regra. Sugestão para começar: "Boas-vindas", 1 chopp a preço de custo, gatilho "No primeiro cadastro".</p>}
        {rules.map((r) => (
          <div key={r.id} className={`px-4 py-3 border-b border-slate-800 ${!r.active ? 'opacity-50' : ''}`}>
            <div className="flex items-center gap-2">
              <Tag size={14} className="text-sky-400 shrink-0" />
              <span className="text-sm font-semibold text-slate-100 flex-1 truncate">{r.name}</span>
              <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-700 text-slate-300">{PROMO_TRIGGER_LABEL[r.trigger]}</span>
              <button onClick={() => openEdit(r)} className="text-slate-500 hover:text-slate-200 touch-btn"><Pencil size={14} /></button>
              <button onClick={() => toggle(r)} className={`text-xs px-2 py-1 rounded-lg touch-btn ${r.active ? 'bg-slate-700 text-slate-300' : 'bg-emerald-800 text-white'}`}>{r.active ? 'Desativar' : 'Ativar'}</button>
            </div>
            <div className="text-xs text-slate-400 mt-1">{describe(r)} · cupom vale {r.validDays} dias · {r.couponsUsed}/{r.couponsIssued} usados</div>
            {r.active && <button onClick={() => setGen({ rule: r, count: '1', result: null })} className="mt-2 flex items-center gap-1.5 text-xs text-emerald-400 touch-btn"><Ticket size={12} /> Gerar cupons</button>}
          </div>
        ))}
      </div>
      {editing && (
        <Modal title={editing === 'new' ? 'Nova regra' : 'Editar regra'} onClose={() => setEditing(null)}>
          <Field label="Nome"><input className={inputCls} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Ex: Boas-vindas, Chopp dobro, Volta pra casa" /></Field>
          <Field label="O que o cupom faz">
            <select className={inputCls} value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value as PromoType })}>
              {(Object.keys(PROMO_TYPE_LABEL) as PromoType[]).map((t) => <option key={t} value={t}>{PROMO_TYPE_LABEL[t]}</option>)}
            </select>
          </Field>
          {form.type !== 'cost_price' && <Field label={form.type === 'percent' ? 'Percentual (%)' : 'Valor (R$)'}><input className={inputCls} type="number" value={form.value} onChange={(e) => setForm({ ...form, value: e.target.value })} /></Field>}
          {form.type === 'cost_price' && <p className="text-xs text-amber-400">Só funciona em produtos com custo cadastrado (Cadastro → Produtos).</p>}
          <Field label="Vale para">
            <div className="flex gap-2">
              {(['all', 'product', 'category'] as const).map((s) => <button key={s} onClick={() => setForm({ ...form, scope: s })} className={`flex-1 py-2 rounded-lg text-xs font-medium touch-btn border ${form.scope === s ? 'bg-sky-900 border-sky-500 text-sky-100' : 'border-slate-600 text-slate-400'}`}>{s === 'all' ? 'Qualquer item' : s === 'product' ? 'Um produto' : 'Uma categoria'}</button>)}
            </div>
          </Field>
          {form.scope === 'product' && <select className={inputCls} value={form.productId} onChange={(e) => setForm({ ...form, productId: e.target.value })}><option value="">Escolha o produto</option>{products.map((p) => <option key={p.id} value={p.id}>{p.name.trim()} — R$ {p.price}</option>)}</select>}
          {form.scope === 'category' && <select className={inputCls} value={form.categoryId} onChange={(e) => setForm({ ...form, categoryId: e.target.value })}><option value="">Escolha a categoria</option>{categories.map((c) => <option key={c.id} value={c.id}>{c.name.trim()}</option>)}</select>}
          <Field label="Quando gerar cupom">
            <select className={inputCls} value={form.trigger} onChange={(e) => setForm({ ...form, trigger: e.target.value as PromoTrigger })}>
              {(Object.keys(PROMO_TRIGGER_LABEL) as PromoTrigger[]).map((t) => <option key={t} value={t}>{PROMO_TRIGGER_LABEL[t]}</option>)}
            </select>
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Validade (dias)"><input className={inputCls} type="number" value={form.validDays} onChange={(e) => setForm({ ...form, validDays: e.target.value })} /></Field>
            <Field label="Usos por cupom"><input className={inputCls} type="number" value={form.maxUses} onChange={(e) => setForm({ ...form, maxUses: e.target.value })} /></Field>
          </div>
          {form.trigger !== 'manual' && <Field label="Texto da mensagem ({nome} {cupom} {item} {validade} {dias})"><textarea className={inputCls + ' min-h-[80px]'} value={form.messageTemplate} onChange={(e) => setForm({ ...form, messageTemplate: e.target.value })} placeholder="Vazio = texto padrão" /></Field>}
          {err && <p className="text-rose-400 text-xs">{err}</p>}
          <button onClick={save} disabled={!form.name || (form.type !== 'cost_price' && !form.value) || (form.scope === 'product' && !form.productId) || (form.scope === 'category' && !form.categoryId)} className="w-full py-3 rounded-xl bg-emerald-600 text-white font-bold touch-btn disabled:opacity-40">Salvar</button>
        </Modal>
      )}
      {gen && (
        <Modal title={`Gerar cupons: ${gen.rule.name}`} onClose={() => setGen(null)}>
          {!gen.result ? (<>
            <p className="text-xs text-slate-400">{describe(gen.rule)}. Cupons avulsos, qualquer cliente pode usar. Para cupom nominal, use a tela do cliente.</p>
            <Field label="Quantos"><input className={inputCls} type="number" value={gen.count} onChange={(e) => setGen({ ...gen, count: e.target.value })} /></Field>
            <button onClick={generate} className="w-full py-3 rounded-xl bg-emerald-600 text-white font-bold touch-btn">Gerar</button>
          </>) : (<>
            <div className="grid grid-cols-2 gap-2">{gen.result.map((c) => <div key={c.id} className="font-mono text-lg font-bold text-center bg-slate-700 rounded-xl py-2 text-white tracking-widest">{c.code}</div>)}</div>
            <button onClick={() => navigator.clipboard?.writeText(gen.result!.map((c) => c.code).join('\n'))} className="w-full py-2.5 rounded-xl bg-slate-700 text-slate-200 text-sm touch-btn flex items-center justify-center gap-2"><Copy size={14} /> Copiar códigos</button>
          </>)}
        </Modal>
      )}
    </div>
  )
}

// ─── Cupons ───────────────────────────────────────────────────
function CuponsTab() {
  const [items, setItems] = useState<CouponDTO[]>([])
  const [status, setStatus] = useState<'active' | 'used' | 'all'>('active')
  const load = useCallback(() => api.get<CouponDTO[]>(`/promos/coupons${status === 'all' ? '' : `?status=${status}`}`).then(setItems).catch(() => setItems([])), [status])
  useEffect(() => { load() }, [load])
  const cancel = async (c: CouponDTO) => { await api.delete(`/promos/coupons/${c.id}`); load() }
  return (
    <div className="flex flex-col h-full">
      <div className="flex gap-2 p-3 shrink-0">
        {(['active', 'used', 'all'] as const).map((s) => <button key={s} onClick={() => setStatus(s)} className={`px-3 py-1.5 rounded-lg text-xs font-semibold touch-btn ${status === s ? 'bg-emerald-700 text-white' : 'bg-slate-800 text-slate-400'}`}>{s === 'active' ? 'Ativos' : s === 'used' ? 'Usados' : 'Todos'}</button>)}
      </div>
      <div className="flex-1 overflow-y-auto">
        {items.length === 0 && <p className="text-slate-500 text-sm text-center py-8">Nenhum cupom</p>}
        {items.map((c) => (
          <div key={c.id} className="flex items-center gap-3 px-4 py-2.5 border-b border-slate-800">
            <span className="font-mono font-bold text-slate-100 tracking-wider">{c.code}</span>
            <div className="flex-1 min-w-0 text-xs text-slate-400 truncate">{c.ruleName}{c.customerName && <span className="text-sky-300"> · {c.customerName}</span>} · {c.origin === 'signup' ? 'boas-vindas' : c.origin === 'winback' ? 'sumido' : 'manual'}</div>
            <span className={`text-[10px] px-1.5 py-0.5 rounded ${c.status === 'active' ? 'bg-emerald-900 text-emerald-300' : c.status === 'used' ? 'bg-slate-700 text-slate-300' : 'bg-rose-900/50 text-rose-300'}`}>{c.status === 'active' ? `até ${fmtDate(c.expiresAt)}` : c.status === 'used' ? `usado ${fmtDate(c.usedAt)}` : c.status}</span>
            {c.status === 'active' && <button onClick={() => cancel(c)} title="Cancelar" className="text-slate-600 hover:text-rose-400 touch-btn"><Ban size={14} /></button>}
          </div>
        ))}
      </div>
    </div>
  )
}

// ─── Alerta ao garçom ─────────────────────────────────────────
interface Upsell { enabled: boolean; minutes: number; minDrinks: number; productId: string | null; template: string }
interface Stats { days: number; total: number; pending: number; offered: number; declined: number; dismissed: number; converted: number; conversionRate: number }
function AlertaTab({ products }: { products: ProductDTO[] }) {
  const [cfg, setCfg] = useState<Upsell | null>(null)
  const [stats, setStats] = useState<Stats | null>(null)
  const [saved, setSaved] = useState(false)
  useEffect(() => { api.get<Upsell>('/alerts/settings').then(setCfg).catch(() => null); api.get<Stats>('/alerts/stats?days=30').then(setStats).catch(() => null) }, [])
  const save = async () => { if (!cfg) return; await api.patch('/alerts/settings', cfg); setSaved(true); setTimeout(() => setSaved(false), 2000) }
  if (!cfg) return <p className="text-slate-500 text-sm p-4">Carregando...</p>
  const kitchenProducts = products.filter((p) => p.sendToKitchen)
  return (
    <div className="h-full overflow-y-auto p-4 flex flex-col gap-4">
      <div className="bg-slate-800 rounded-xl p-4 flex flex-col gap-3">
        <div className="flex items-center gap-2 text-xs uppercase text-slate-500 font-semibold"><Bell size={14} /> Mesa só na bebida</div>
        <p className="text-slate-400 text-xs">A cada minuto o sistema olha as mesas abertas. Mesa aberta há mais de <b>{cfg.minutes} min</b>, com <b>{cfg.minDrinks}+</b> bebidas e nada de cozinha, gera um aviso no celular do garçom que lançou por último, sugerindo o item abaixo. O garçom marca "ofereci" ou "não quis"; se entrar comida depois, conta como conversão.</p>
        <label className="flex items-center gap-2 text-sm text-slate-300"><input type="checkbox" checked={cfg.enabled} onChange={(e) => setCfg({ ...cfg, enabled: e.target.checked })} className="accent-emerald-500" /> Ligado</label>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Minutos de mesa aberta"><input className={inputCls} type="number" value={cfg.minutes} onChange={(e) => setCfg({ ...cfg, minutes: Number(e.target.value) })} /></Field>
          <Field label="Mínimo de bebidas"><input className={inputCls} type="number" value={cfg.minDrinks} onChange={(e) => setCfg({ ...cfg, minDrinks: Number(e.target.value) })} /></Field>
        </div>
        <Field label="Item sugerido">
          <select className={inputCls} value={cfg.productId ?? ''} onChange={(e) => setCfg({ ...cfg, productId: e.target.value || null })}>
            <option value="">(genérico: "uma porção")</option>
            {kitchenProducts.map((p) => <option key={p.id} value={p.id}>{p.name.trim()} — R$ {p.price}</option>)}
          </select>
        </Field>
        <Field label="Texto ({mesa} {nome} {min} {produto})"><textarea className={inputCls + ' min-h-[70px]'} value={cfg.template} onChange={(e) => setCfg({ ...cfg, template: e.target.value })} /></Field>
        <button onClick={save} className="py-2.5 rounded-xl bg-emerald-600 text-white font-bold text-sm touch-btn">{saved ? 'Salvo ✓' : 'Salvar'}</button>
      </div>
      {stats && (
        <div className="bg-slate-800 rounded-xl p-4">
          <div className="text-xs uppercase text-slate-500 font-semibold mb-2">Últimos {stats.days} dias</div>
          <div className="grid grid-cols-5 gap-2 text-center">
            {[['Alertas', stats.total], ['Ofereceu', stats.offered], ['Não quis', stats.declined], ['Virou comida', stats.converted], ['Conversão', `${stats.conversionRate}%`]].map(([l, v]) => (
              <div key={String(l)}><div className="text-xl font-bold text-slate-100">{v}</div><div className="text-[10px] uppercase text-slate-500">{l}</div></div>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}

type Tab = 'regras' | 'cupons' | 'alerta'
export default function Promocoes() {
  const navigate = useNavigate()
  const [tab, setTab] = useState<Tab>('regras')
  const [products, setProducts] = useState<ProductDTO[]>([])
  const [categories, setCategories] = useState<CategoryDTO[]>([])
  useEffect(() => {
    api.get<ProductDTO[]>('/products').then((p) => setProducts(p.sort((a, b) => a.name.localeCompare(b.name)))).catch(() => null)
    api.get<CategoryDTO[]>('/products/categories').then(setCategories).catch(() => null)
  }, [])
  const TABS: { id: Tab; label: string; icon: typeof Tag }[] = [{ id: 'regras', label: 'Regras', icon: Tag }, { id: 'cupons', label: 'Cupons', icon: Ticket }, { id: 'alerta', label: 'Alerta garçom', icon: Bell }]
  return (
    <div className="h-full flex flex-col bg-slate-900">
      <div className="flex items-center gap-3 px-4 py-3 bg-slate-800 border-b border-slate-700 shrink-0">
        <button onClick={() => navigate('/')} className="text-slate-400 hover:text-slate-200 touch-btn"><ArrowLeft size={22} /></button>
        <span className="text-slate-200 font-medium flex-1">Promoções</span>
      </div>
      <div className="flex bg-slate-800 border-b border-slate-700 shrink-0">
        {TABS.map(({ id, label, icon: Icon }) => (
          <button key={id} onClick={() => setTab(id)} className={`flex-1 flex flex-col items-center gap-1 py-2.5 text-xs font-medium touch-btn ${tab === id ? 'text-emerald-400 border-b-2 border-emerald-400' : 'text-slate-500 hover:text-slate-300'}`}><Icon size={18} />{label}</button>
        ))}
      </div>
      <div className="flex-1 min-h-0">
        {tab === 'regras' && <RegrasTab products={products} categories={categories} />}
        {tab === 'cupons' && <CuponsTab />}
        {tab === 'alerta' && <AlertaTab products={products} />}
      </div>
    </div>
  )
}
