import type { Asset, Currency, Snapshot } from '../domain/ledger'
import { normalizeSource } from '../domain/ledger'

const amountFormat = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 0 })
const percentFormat = new Intl.NumberFormat('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

type BalanceIndex = {
  byId: Map<string, Asset>
  byName?: Map<string, Asset | null>
}
// Edits replace the snapshot's asset array, so old indexes can be garbage collected.
const balanceIndexes = new WeakMap<Asset[], BalanceIndex>()

function nameKey(asset: Asset) {
  return `${asset.currency}:${normalizeSource(asset.source)}`
}

export function balanceChange(asset: Asset, previous: Snapshot | undefined): number | null {
  if (!previous) return null
  let index = balanceIndexes.get(previous.assets)
  if (!index) {
    const byId = new Map<string, Asset>()
    for (const item of previous.assets) if (!byId.has(item.id)) byId.set(item.id, item)
    index = { byId }
    balanceIndexes.set(previous.assets, index)
  }
  const byId = index.byId.get(asset.id)
  if (byId) return byId.currency === asset.currency ? asset.amountMinor - byId.amountMinor : null

  // Recreated or imported records can retain their source name but have a new ID.
  if (!index.byName) {
    const byName = new Map<string, Asset | null>()
    for (const item of previous.assets) {
      const key = nameKey(item)
      byName.set(key, byName.has(key) ? null : item)
    }
    index.byName = byName
  }
  const match = index.byName.get(nameKey(asset))
  return match ? asset.amountMinor - match.amountMinor : null
}

export function moneyChangeClass(change: number | null): string {
  return change === null || change === 0 ? '' : change > 0 ? ' money-up' : ' money-down'
}

export function formatMoneyChange(change: number | null, currency: Currency, { showCurrency = true }: { showCurrency?: boolean } = {}): string {
  if (change === null) return '待汇率'
  const amount = amountFormat.format(Math.abs(change) / (currency === 'JPY' ? 1 : 100))
  const sign = change > 0 ? '+ ' : change < 0 ? '- ' : ''
  return `${sign}${amount}${showCurrency ? ` ${currency}` : ''}`
}

export function formatPercent(value: number | null): string {
  if (value === null) return '—'
  return `${value > 0 ? '+' : ''}${percentFormat.format(value)}%`
}
