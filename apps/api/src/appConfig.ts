import { readFileSync, writeFileSync, existsSync } from 'fs'
import { join, dirname } from 'path'
import { fileURLToPath } from 'url'

const CONFIG_PATH = join(dirname(fileURLToPath(import.meta.url)), '../pdv-config.json')

export interface AppConfig {
  establishment: {
    name: string
    address: string
    cnpj: string
    phone: string
  }
  printer: {
    type: 'html' | 'network' | 'usb'
    ip: string
    port: number
    width: 58 | 80
    characterSet: string
  }
  kitchenPrinter: {
    enabled: boolean
    ip: string
    port: number
    width: 58 | 80
  }
  features: {
    // Divisão por pessoa dentro da mesa (botões Mesa / Victor / Adriana... na comanda)
    guests: boolean
    // Ticket de pedido (bebidas) na impressora do balcão, para produtos marcados "imprime no balcão"
    counterTickets: boolean
    // CRM, cupons, estoque e alertas ao garçom (Bets). Vem SÓ da variável de ambiente
    // FEATURE_CRM=true (o arquivo some a cada deploy no Railway; a variável não).
    crm: boolean
    // Várias fichas (submesas) no mesmo número de mesa. Variável FEATURE_SUBTABLES=true.
    subTables: boolean
    // Tela de pagamento nova em passos (quem, como, quanto). Variável FEATURE_PAYMENT_V2=true.
    paymentV2: boolean
  }
}

const envFlag = (name: string) => process.env[name] === 'true' || process.env[name] === '1'
// Chaves que só a variável de ambiente controla (ignoram o arquivo e o PATCH /config)
function envFeatures() {
  return { crm: envFlag('FEATURE_CRM'), subTables: envFlag('FEATURE_SUBTABLES'), paymentV2: envFlag('FEATURE_PAYMENT_V2') }
}

const DEFAULTS: AppConfig = {
  establishment: { name: 'Bar & Restaurante', address: '', cnpj: '', phone: '' },
  printer: { type: 'html', ip: '192.168.2.15', port: 9100, width: 80, characterSet: 'PC860_PORTUGUESE' },
  kitchenPrinter: {
    enabled: false,
    ip: process.env.KITCHEN_PRINTER_IP ?? '192.168.1.50',
    port: 9100,
    width: 80,
  },
  features: { guests: true, counterTickets: true, crm: false, subTables: false, paymentV2: false },
}

export function readConfig(): AppConfig {
  if (!existsSync(CONFIG_PATH)) return { ...structuredClone(DEFAULTS), features: { ...DEFAULTS.features, ...envFeatures() } }
  try {
    const stored = JSON.parse(readFileSync(CONFIG_PATH, 'utf-8')) as Partial<AppConfig>
    return {
      establishment: { ...DEFAULTS.establishment, ...stored.establishment },
      printer: { ...DEFAULTS.printer, ...stored.printer },
      kitchenPrinter: { ...DEFAULTS.kitchenPrinter, ...stored.kitchenPrinter },
      features: { ...DEFAULTS.features, ...stored.features, ...envFeatures() },
    }
  } catch {
    return { ...structuredClone(DEFAULTS), features: { ...DEFAULTS.features, ...envFeatures() } }
  }
}

export function writeConfig(patch: Partial<AppConfig>): AppConfig {
  const current = readConfig()
  const next: AppConfig = {
    establishment: { ...current.establishment, ...patch.establishment },
    printer: { ...current.printer, ...patch.printer },
    kitchenPrinter: { ...current.kitchenPrinter, ...patch.kitchenPrinter },
    features: { ...current.features, ...patch.features, ...envFeatures() },
  }
  writeFileSync(CONFIG_PATH, JSON.stringify(next, null, 2), 'utf-8')
  return next
}
