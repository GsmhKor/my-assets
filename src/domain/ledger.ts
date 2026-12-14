import { recordAssetActivity, resolveAssetActivity } from './assetActivity.ts'
import type { AssetActivity } from './assetActivity.ts'

export type Currency = 'JPY' | 'CNY'
export interface Rate {
  cnyToJpy: number
  date: string
  fetchedAt: string
  source: 'Frankfurter' | '手动'
}
export interface Asset {
  id: string
  source: string
  currency: Currency
  amountMinor: number
  updatedDay: string
  updatedAt: string
}
export interface Totals { JPY: number; CNY: number }
export interface Snapshot {
  day: string
  savedAt: string
  assets: Asset[]
  totals: Totals
  rate: Rate | null
  rateFinalized?: boolean
}
export interface Ledger {
  revision: number
  assets: Asset[]
  snapshots: Snapshot[]
  assetActivity?: Record<string, AssetActivity>
}
export interface Draft { id?: string; source: string; currency: Currency; amount: string }
export const EMPTY_LEDGER: Ledger = { revision: 0, assets: [], snapshots: [] }
export const MAX_AMOUNT_MINOR = 90_000_000_000
export const MAX_TOTAL_MINOR = 900_000_000_000

export function localDay(date = new Date()): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}
export function validDay(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const date = new Date(`${value}T12:00:00Z`)
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value
}
export function shiftDay(day: string, delta: number) {
  const date = new Date(`${day}T12:00:00Z`)
  date.setUTCDate(date.getUTCDate() + delta)
  return date.toISOString().slice(0, 10)
}
export function currencyName(currency: Currency) { return currency === 'JPY' ? '日元' : '人民币' }
export function parseAmount(input: string, currency: Currency): number {
  const value = input.trim().replace(/−/g, '-')
  if (!/^-?\d+$/.test(value)) throw new Error(`${currencyName(currency)}请输入整数，可为负数或零。`)
  const units = BigInt(value.replace('-', '')) * (currency === 'JPY' ? 1n : 100n)
  if (units > BigInt(MAX_AMOUNT_MINOR)) throw new Error('金额过大，请检查输入。')
  return Number(value.startsWith('-') ? -units : units)
}
export function amountInput(asset: Asset, precision: 'whole' | 'exact' = 'whole') {
  if (asset.currency === 'JPY') return String(asset.amountMinor)
  const digits = precision === 'exact' && asset.amountMinor % 100 !== 0 ? 2 : 0
  return (asset.amountMinor / 100).toFixed(digits)
}
function editedAmount(input: string, currency: Currency, original?: Asset): number {
  // Older balances may include cents. Only an unchanged amount can carry them forward.
  if (original?.currency === currency && input === amountInput(original, 'exact')) return original.amountMinor
  return parseAmount(input, currency)
}
export function sumAssets(assets: Asset[]): Totals {
  const totals = { JPY: 0, CNY: 0 }
  const gross = { JPY: 0, CNY: 0 }
  for (const asset of assets) {
    gross[asset.currency] += Math.abs(asset.amountMinor)
    if (!Number.isSafeInteger(gross[asset.currency]) || gross[asset.currency] > MAX_TOTAL_MINOR) throw new Error('资产累计金额过大。')
    totals[asset.currency] += asset.amountMinor
  }
  return totals
}
export function investmentKind(asset: Pick<Asset, 'source'>): 'capital' | 'cash' | 'profit' | null {
  if (asset.source === '投资本金') return 'capital'
  if (asset.source === '投资现金') return 'cash'
  if (asset.source === '盈利') return 'profit'
  return null
}
export function reportedAssetTotals(totals: Totals, assets: readonly Asset[]): Totals {
  const result = { ...totals }
  for (const asset of assets) {
    const kind = investmentKind(asset)
    // Legacy capital and recorded profit are inputs to investment statistics, not separate balances.
    if (kind === 'capital' || kind === 'profit') result[asset.currency] -= asset.amountMinor
  }
  return result
}
export function validRate(value: unknown): value is Rate {
  if (!value || typeof value !== 'object') return false
  const rate = value as Rate
  return Number.isFinite(rate.cnyToJpy) && rate.cnyToJpy >= 0.01 && rate.cnyToJpy <= 1000 && validDay(rate.date)
    && typeof rate.fetchedAt === 'string' && Number.isFinite(Date.parse(rate.fetchedAt))
    && (rate.source === 'Frankfurter' || rate.source === '手动')
}
export function newerRate(current: Rate | null, candidate: Rate | null, today: string): Rate | null {
  const saved = validRate(current) && current.date <= today ? current : null
  if (!validRate(candidate) || candidate.date > today) return saved
  if (!saved || candidate.date > saved.date) return candidate
  if (candidate.date < saved.date) return saved
  return Date.parse(candidate.fetchedAt) >= Date.parse(saved.fetchedAt) ? candidate : saved
}
function roundedDivide(numerator: bigint, denominator: bigint): bigint {
  const sign = numerator < 0n ? -1n : 1n
  const absolute = numerator < 0n ? -numerator : numerator
  return sign * ((absolute + denominator / 2n) / denominator)
}
// Sum native minor units first; round once, symmetrically for assets and debts.
export function convertedTotal(totals: Totals, currency: Currency, rate: Rate | null): number | null {
  const other = currency === 'JPY' ? 'CNY' : 'JPY'
  if (totals[other] === 0) return totals[currency]
  if (!validRate(rate)) return null
  const scaled = BigInt(Math.round(rate.cnyToJpy * 100_000_000))
  const result = currency === 'JPY'
    ? roundedDivide(BigInt(totals.JPY) * 10_000_000_000n + BigInt(totals.CNY) * scaled, 10_000_000_000n)
    : roundedDivide(BigInt(totals.CNY) * scaled + BigInt(totals.JPY) * 10_000_000_000n, scaled)
  const number = Number(result)
  if (!Number.isSafeInteger(number)) throw new Error('折算金额过大，无法精确显示。')
  return number
}
export function investmentSummary(assets: readonly Asset[], rate: Rate | null, currency: Currency = 'CNY'): { cash: number | null; returnPercent: number | null } {
  const cashAssets = assets.filter(asset => investmentKind(asset) === 'cash')
  const profitAssets = assets.filter(asset => investmentKind(asset) === 'profit')
  const cash = convertedTotal(sumAssets(cashAssets), currency, rate)
  const profit = profitAssets.length ? convertedTotal(sumAssets(profitAssets), currency, rate) : null
  if (cash === null || profit === null || !cashAssets.length) return { cash, returnPercent: null }
  const capital = cash - profit
  return { cash, returnPercent: capital > 0 ? profit / capital * 100 : null }
}
export function lentOutTotal(assets: readonly Asset[], rate: Rate | null, currency: Currency = 'CNY'): number | null {
  const lentOut = assets.filter(asset => asset.source.includes('投资') && !investmentKind(asset))
  return convertedTotal(sumAssets(lentOut), currency, rate)
}
export function creditCardDebtTotal(assets: readonly Asset[], rate: Rate | null): number | null {
  const total = convertedTotal(sumAssets(assets.filter(asset => asset.source.includes('信用卡'))), 'CNY', rate)
  return total === null ? null : Math.abs(total)
}
export function creditCardDebtSummary(assets: readonly Asset[], snapshots: Snapshot[], rate: Rate | null, today: string): { total: number | null; change: number | null } {
  const total = creditCardDebtTotal(assets, rate)
  const previous = previousBalanceSnapshot(snapshots, today)
  // Compare positive debt balances at the same rate: more debt is an increase.
  const previousTotal = previous ? creditCardDebtTotal(previous.assets, rate) : null
  return { total, change: total === null || previousTotal === null ? null : total - previousTotal }
}
const moneyFormats = new Map<string, Intl.NumberFormat>()
export function money(minor: number | null, currency: Currency, fractionDigits = 0): string {
  if (minor === null) return '待汇率'
  const key = `${currency}:${fractionDigits}`
  let format = moneyFormats.get(key)
  if (!format) {
    format = new Intl.NumberFormat('zh-CN', { style: 'currency', currency, currencyDisplay: 'code', minimumFractionDigits: fractionDigits, maximumFractionDigits: fractionDigits })
    moneyFormats.set(key, format)
  }
  return format.format(minor / (currency === 'JPY' ? 1 : 100))
}
export function normalizeSource(value: string) { return value.normalize('NFKC').trim().toLocaleLowerCase() }
export function validAssetSource(value: unknown): value is string {
  if (typeof value !== 'string' || value.length < 1 || value.length > 60 || value !== value.trim()) return false
  for (let index = 0; index < value.length; index++) {
    if (value.charCodeAt(index) < 32) return false
  }
  return true
}
export function recordSnapshot(ledger: Ledger, assets: Asset[], rate: Rate | null, now = new Date()): Ledger {
  const day = localDay(now)
  if (ledger.snapshots.some(snapshot => snapshot.day > day)) throw new Error('设备日期早于已有记录，请先校正设备日期。')
  if (rate && (!validRate(rate) || rate.date > day)) throw new Error('汇率日期或数值无效，请刷新汇率。')
  const snapshotRate = rate?.date === day ? rate : null
  const totals = sumAssets(assets)
  convertedTotal(totals, 'JPY', snapshotRate)
  convertedTotal(totals, 'CNY', snapshotRate)
  const snapshot: Snapshot = { day, savedAt: now.toISOString(), assets: structuredClone(assets), totals, rate: snapshotRate ? { ...snapshotRate } : null, rateFinalized: false }
  return { ...ledger, revision: ledger.revision + 1, assets, assetActivity: resolveAssetActivity({ ...ledger, assets }, day), snapshots: [...ledger.snapshots.filter(item => item.day !== day), snapshot] }
}
// A cached quote may be used on the home screen, but snapshots require that day's quote.
function sameDayRate(ledger: Ledger, rate: Rate | null, day: string): Rate | null {
  const latest = ledger.snapshots.at(-1)
  const selected = newerRate(latest?.day === day ? latest.rate : null, rate, day)
  return selected?.date === day ? selected : null
}
// Undefined means no write. Null means save today's balances without a same-day quote.
export function dailySnapshotRate(ledger: Ledger, rate: Rate | null, now: Date): Rate | null | undefined {
  const day = localDay(now)
  const latest = ledger.snapshots.at(-1)
  if (!latest && !ledger.assets.length) return undefined
  if (latest && latest.day > day) throw new Error('设备日期早于已有记录，请先校正设备日期。')
  const usable = sameDayRate(ledger, rate, day)
  if (latest?.day !== day) return usable
  if (!usable) return undefined
  if (latest.rate?.date === usable.date && latest.rate.cnyToJpy === usable.cnyToJpy && latest.rate.source === usable.source) return undefined
  return usable
}
// A check is idempotent: keep one record per local day and do not invent missed days.
export function ensureDailySnapshot(ledger: Ledger, rate: Rate | null, now = new Date()): Ledger {
  const usable = dailySnapshotRate(ledger, rate, now)
  return usable === undefined ? ledger : recordSnapshot(ledger, ledger.assets, usable, now)
}
export function finalizeSnapshotRate(ledger: Ledger, day: string, rate: Rate | null, now = new Date()): Ledger {
  if (!validDay(day) || day >= localDay(now) || (rate !== null && (!validRate(rate) || rate.date !== day))) throw new Error('历史汇率必须与快照日期一致。')
  const snapshot = ledger.snapshots.find(item => item.day === day)
  if (!snapshot || snapshot.rateFinalized || snapshot.rate?.source === '手动') return ledger
  const finalized = rate !== null || day < shiftDay(localDay(now), -1)
  if (rate === null && snapshot.rate === null && snapshot.rateFinalized === finalized) return ledger
  // Only an as-of-date lookup can finalize a past quote; balances and savedAt stay intact.
  // No same-day quote means no historical conversion. Retry yesterday's missing
  // quote in case publication is delayed; do not borrow another day's quote.
  return { ...ledger, revision: ledger.revision + 1, snapshots: ledger.snapshots.map(item => item.day === day ? { ...item, rate: rate ? { ...rate } : null, rateFinalized: finalized } : item) }
}
export function resetHistory(ledger: Ledger, rate: Rate | null, now = new Date()): Ledger {
  // Keep current balances and replace every old snapshot with today's baseline.
  return recordSnapshot({ ...ledger, assetActivity: resolveAssetActivity(ledger, localDay(now)), snapshots: [] }, ledger.assets, rate, now)
}
export function saveAsset(ledger: Ledger, draft: Draft, rate: Rate | null, now = new Date(), newId: string = crypto.randomUUID()): Ledger {
  const source = draft.source.trim()
  if (!validAssetSource(source)) throw new Error('请输入 1～60 字的资产来源。')
  if (draft.currency !== 'JPY' && draft.currency !== 'CNY') throw new Error('只支持日元和人民币。')
  const original = draft.id ? ledger.assets.find(asset => asset.id === draft.id) : undefined
  if (draft.id && !original) throw new Error('这条资产已被删除，请刷新后重试。')
  const normalized = normalizeSource(source)
  if (ledger.assets.some(asset => asset.id !== draft.id && asset.currency === draft.currency && normalizeSource(asset.source) === normalized)) throw new Error('这个币种下已有同名来源，请点击原记录更新余额。')
  const day = localDay(now)
  const asset: Asset = { id: draft.id ?? newId, source, currency: draft.currency, amountMinor: editedAmount(draft.amount, draft.currency, original), updatedDay: day, updatedAt: now.toISOString() }
  const assets = draft.id ? ledger.assets.map(item => item.id === draft.id ? asset : item) : [...ledger.assets, asset]
  return recordSnapshot({ ...ledger, assetActivity: recordAssetActivity(ledger, asset, day) }, assets, sameDayRate(ledger, rate, day), now)
}
export function removeAsset(ledger: Ledger, id: string, rate: Rate | null, now = new Date()) {
  if (!ledger.assets.some(asset => asset.id === id)) throw new Error('这条资产已不存在。')
  return recordSnapshot(ledger, ledger.assets.filter(asset => asset.id !== id), sameDayRate(ledger, rate, localDay(now)), now)
}
export interface HistoryPoint { day: string; snapshot: Snapshot }
export function historyDisplayRate(snapshot: Snapshot, today: string, currentRate?: Rate | null): Rate | null {
  const live = snapshot.day === today && currentRate !== undefined
  const rate = live ? currentRate : snapshot.rate
  return validRate(rate) && (live ? rate.date <= snapshot.day : rate.date === snapshot.day) ? rate : null
}
export function correctSnapshotAmount(ledger: Ledger, day: string, assetId: string, amount: string, now = new Date()): Ledger {
  if (!validDay(day) || day > localDay(now)) throw new Error('请选择今天或之前的快照日期。')
  const snapshot = ledger.snapshots.find(item => item.day === day)
  if (!snapshot) throw new Error('此日期没有保存的快照，请重新打开历史记录。')
  const asset = snapshot.assets.find(item => item.id === assetId)
  if (!asset) throw new Error('这条资产不在所选快照中，请重新打开历史记录。')
  const corrected = { ...asset, amountMinor: editedAmount(amount, asset.currency, asset), updatedDay: day, updatedAt: now.toISOString() }
  const assets = snapshot.assets.map(item => item.id === assetId ? corrected : item)
  const totals = sumAssets(assets)
  convertedTotal(totals, 'JPY', snapshot.rate)
  convertedTotal(totals, 'CNY', snapshot.rate)
  const updated = { ...snapshot, assets, totals, savedAt: now.toISOString() }
  return {
    ...ledger,
    revision: ledger.revision + 1,
    assetActivity: resolveAssetActivity(ledger, localDay(now)),
    assets: ledger.snapshots.at(-1)?.day === day ? structuredClone(assets) : ledger.assets,
    snapshots: ledger.snapshots.map(item => item.day === day ? updated : item),
  }
}
export function historyBetween(snapshots: Snapshot[], from: string, to: string): HistoryPoint[] {
  if (!validDay(from) || !validDay(to) || from > to) return []
  // Missing dates are not records and must not be recreated after backup restore.
  return snapshots.filter(snapshot => snapshot.day >= from && snapshot.day <= to)
    .sort((a, b) => a.day.localeCompare(b.day))
    .map(snapshot => ({ day: snapshot.day, snapshot }))
}

function previousBalanceSnapshot(snapshots: Snapshot[], today: string): Snapshot | undefined {
  const yesterday = shiftDay(today, -1)
  // The home balance still compares against the last balance known yesterday.
  let previous: Snapshot | undefined
  for (const snapshot of snapshots) {
    if (snapshot.day <= yesterday && (!previous || snapshot.day >= previous.day)) previous = snapshot
  }
  return previous
}
export function totalChangeAmount(current: number | null, snapshots: Snapshot[], currency: Currency, rate: Rate | null, today: string): number | null {
  const previous = previousBalanceSnapshot(snapshots, today)
  if (current === null || !previous) return null
  // Compare balances at the same exchange rate so a rate refresh is not shown as a deposit or withdrawal.
  const previousTotal = convertedTotal(reportedAssetTotals(previous.totals, previous.assets), currency, rate)
  return previousTotal === null ? null : current - previousTotal
}
