import { prisma } from './prisma.js'

// Configurações persistidas no banco (tabela Setting). JSON por chave.
export async function getSetting<T>(key: string, fallback: T): Promise<T> {
  const row = await prisma.setting.findUnique({ where: { key } })
  if (!row) return fallback
  try { return { ...(fallback as object), ...(JSON.parse(row.value) as object) } as T } catch { return fallback }
}

export async function setSetting<T>(key: string, value: T): Promise<T> {
  const current = await getSetting<Partial<T>>(key, {})
  const next = { ...current, ...value }
  await prisma.setting.upsert({ where: { key }, create: { key, value: JSON.stringify(next) }, update: { value: JSON.stringify(next) } })
  return next as T
}
