// Telefone: guardado só com dígitos e DDI (55DDDNÚMERO). Aceita o que o caixa digitar.
export function normalizePhone(raw: string): string | null {
  const d = (raw ?? '').replace(/\D/g, '')
  if (d.length < 10) return null
  if (d.length === 10 || d.length === 11) return '55' + d
  if (d.length === 12 || d.length === 13) return d.startsWith('55') ? d : null
  return null
}

export function formatPhone(p: string): string {
  const d = p.replace(/\D/g, '')
  const local = d.startsWith('55') ? d.slice(2) : d
  if (local.length === 11) return `(${local.slice(0, 2)}) ${local.slice(2, 7)}-${local.slice(7)}`
  if (local.length === 10) return `(${local.slice(0, 2)}) ${local.slice(2, 6)}-${local.slice(6)}`
  return p
}
