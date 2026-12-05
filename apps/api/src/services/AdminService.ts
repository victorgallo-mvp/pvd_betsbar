import { prisma } from '../lib/prisma.js'
import bcrypt from 'bcryptjs'


const num = (v: unknown) => (v == null ? null : Number(v))
const productOut = <T extends { price: unknown; cost: unknown }>(p: T) => ({ ...p, price: Number(p.price), cost: num(p.cost) })
const str = (v: unknown) => (v == null ? null : String(v))

// Campos do produto cuja alteração vale registrar (análise de preço/promoção)
const TRACKED: Array<'price' | 'cost' | 'name' | 'active'> = ['price', 'cost', 'name', 'active']

export const AdminService = {
  // ── Products ──────────────────────────────────────────────
  async listProducts(includeInactive = true) {
    const rows = await prisma.product.findMany({
      where: includeInactive ? undefined : { active: true },
      include: { category: { select: { id: true, name: true, color: true } } },
      orderBy: [{ category: { displayOrder: 'asc' } }, { name: 'asc' }],
    })
    return rows.map(productOut)
  },

  async createProduct(data: {
    categoryId: string
    name: string
    price: number
    cost?: number | null
    isFavorite: boolean
    sendToKitchen: boolean
    sendToCounter: boolean
  }) {
    const row = await prisma.product.create({ data })
    // Produto novo costuma ser promoção ("Chopp promoção R$5"): fica registrado com o preço de nascimento
    await prisma.productChange.create({
      data: { productId: row.id, productName: row.name, field: 'created', oldValue: null, newValue: JSON.stringify({ price: Number(row.price), cost: num(row.cost) }) },
    }).catch(() => {})
    return productOut(row)
  },

  async updateProduct(
    id: string,
    data: Partial<{ categoryId: string; name: string; price: number; cost: number | null; isFavorite: boolean; sendToKitchen: boolean; sendToCounter: boolean; active: boolean }>,
  ) {
    const before = await prisma.product.findUniqueOrThrow({ where: { id } })
    const row = await prisma.product.update({ where: { id }, data })
    const changes = TRACKED
      .filter((f) => data[f] !== undefined && str(num(before[f]) ?? before[f]) !== str(num(row[f]) ?? row[f]))
      .map((f) => ({ productId: id, productName: row.name, field: f, oldValue: str(f === 'price' || f === 'cost' ? num(before[f]) : before[f]), newValue: str(f === 'price' || f === 'cost' ? num(row[f]) : row[f]) }))
    if (changes.length) await prisma.productChange.createMany({ data: changes }).catch(() => {})
    return productOut(row)
  },

  // Histórico de alterações de produto no período (preço, custo, nome, ativo, criação)
  async listProductChanges(from: Date, to: Date, productId?: string) {
    return prisma.productChange.findMany({
      where: { changedAt: { gte: from, lte: to }, ...(productId && { productId }) },
      orderBy: { changedAt: 'desc' },
      take: 1000,
    })
  },

  async removeProduct(id: string) {
    const before = await prisma.product.findUnique({ where: { id } })
    if (before) await prisma.productChange.create({ data: { productId: id, productName: before.name, field: 'deleted', oldValue: String(Number(before.price)), newValue: null } }).catch(() => {})
    try {
      await prisma.product.delete({ where: { id } })
    } catch {
      // FK constraint (product has sale history) — deactivate instead
      await prisma.product.update({ where: { id }, data: { active: false } })
    }
  },

  // ── Categories ────────────────────────────────────────────
  async listCategories(includeInactive = true) {
    return prisma.category.findMany({
      where: includeInactive ? undefined : { active: true },
      orderBy: { displayOrder: 'asc' },
    })
  },

  async createCategory(data: {
    name: string
    color: string
    icon: string
    displayOrder: number
  }) {
    return prisma.category.create({ data })
  },

  async updateCategory(
    id: string,
    data: Partial<{ name: string; color: string; icon: string; displayOrder: number; active: boolean }>,
  ) {
    return prisma.category.update({ where: { id }, data })
  },

  // ── Tables ────────────────────────────────────────────────
  async listAllTables() {
    return prisma.table.findMany({ orderBy: { number: 'asc' } })
  },

  async createTable(number: number) {
    const existing = await prisma.table.findUnique({ where: { number } })
    if (existing) throw new Error(`Mesa ${number} já existe.`)
    return prisma.table.create({ data: { number, status: 'free' } })
  },

  async removeTable(id: string) {
    const table = await prisma.table.findUniqueOrThrow({ where: { id } })
    if (table.status !== 'free') throw new Error('Mesa tem venda ativa — encerre antes de remover.')
    return prisma.table.delete({ where: { id } })
  },

  // ── Users ─────────────────────────────────────────────────
  async listUsers() {
    return prisma.user.findMany({
      select: { id: true, name: true, role: true, active: true, createdAt: true },
      orderBy: { name: 'asc' },
    })
  },

  // PIN repetido deixaria um usuário entrar como outro (login compara contra todos).
  async assertPinUnique(pin: string, exceptUserId?: string) {
    const users = await prisma.user.findMany({ select: { id: true, pin: true, name: true } })
    for (const u of users) {
      if (u.id === exceptUserId) continue
      if (await bcrypt.compare(pin, u.pin)) throw new Error('Esse PIN já está em uso por outro usuário')
    }
  },

  async createUser(data: { name: string; pin: string; role: string }) {
    await AdminService.assertPinUnique(data.pin)
    const hashedPin = await bcrypt.hash(data.pin, 10)
    return prisma.user.create({
      data: { name: data.name, pin: hashedPin, role: data.role },
      select: { id: true, name: true, role: true, active: true, createdAt: true },
    })
  },

  async updateUser(
    id: string,
    data: Partial<{ name: string; role: string; active: boolean }>,
  ) {
    return prisma.user.update({
      where: { id },
      data,
      select: { id: true, name: true, role: true, active: true, createdAt: true },
    })
  },

  async changePin(id: string, newPin: string) {
    await AdminService.assertPinUnique(newPin, id)
    const hashedPin = await bcrypt.hash(newPin, 10)
    return prisma.user.update({
      where: { id },
      data: { pin: hashedPin },
      select: { id: true, name: true },
    })
  },
}
