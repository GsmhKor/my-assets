import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { Currency, Rate, Snapshot, Totals } from '../domain/ledger'
import { localDay, shiftDay } from '../domain/ledger'
import { moneyChangeClass } from './balanceChange'
import { cachedRateHistory, fetchRateHistory, RATE_HISTORY_TTL, recentRatePoints, snapshotRatePoints } from '../services/rateHistory'
import type { RatePoint } from '../services/rateHistory'

const dateValue = (day: string) => Date.parse(`${day}T00:00:00Z`)
const amount = new Intl.NumberFormat('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format
const timeFormat = new Intl.DateTimeFormat('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })

const RateChart = memo(function RateChart({ points }: { points: RatePoint[] }) {
  const latest = points.at(-1)
  if (!latest) return null
  const values = points.map(point => point.cny)
  const low = Math.min(...values)
  const high = Math.max(...values)
  const padding = Math.max((high - low) * 0.15, high * 0.001, 0.05)
  const min = Math.max(0, low - padding)
  const max = high + padding
  const left = 74, right = 458, top = 18, bottom = 194
  const firstDate = points[0].day
  const lastDate = latest.day
  const start = dateValue(firstDate)
  const span = dateValue(lastDate) - start
  const x = (day: string) => span === 0 ? (left + right) / 2 : left + (dateValue(day) - start) / span * (right - left)
  const y = (value: number) => bottom - (value - min) / (max - min) * (bottom - top)
  return <>
    <p className="rate-history-latest money"><strong>{amount(latest.cny)}</strong><span>元 · {latest.day}</span></p>
    <svg viewBox="0 0 480 228" role="img" aria-label={`汇率折线图，10000 日元对应的人民币金额，${firstDate} 至 ${lastDate}，${points.length} 天记录，最低 ${amount(low)} 元，最高 ${amount(high)} 元`}>
      {Array.from({ length: 5 }, (_, i) => {
        const value = min + (max - min) * i / 4
        return <g key={i}><line className="chart-axis" x1={left} x2={right} y1={y(value)} y2={y(value)} /><text className="chart-tick" x={left - 8} y={y(value) + 3} textAnchor="end">{amount(value)}</text></g>
      })}
      <line className="chart-axis" x1={left} x2={left} y1={top} y2={bottom} />
      <polyline className="chart-line" points={points.map(point => `${x(point.day)},${y(point.cny)}`).join(' ')} />
      {points.length === 1 && <circle cx={x(latest.day)} cy={y(latest.cny)} r="3" fill="var(--accent)" />}
      {points.map(point => <circle key={point.day} cx={x(point.day)} cy={y(point.cny)} r="5" fill="transparent"><title>{point.day} · {amount(point.cny)} 元 / 10000 日元</title></circle>)}
      <text className="chart-tick" x={x(firstDate)} y="216" textAnchor={points.length === 1 ? 'middle' : 'start'}>{firstDate}</text>
      {points.length > 1 && <text className="chart-tick" x={right} y="216" textAnchor="end">{lastDate}</text>}
    </svg>
    {points.length === 1 && <p className="small muted">已有 1 天记录，积累后即可连成曲线。</p>}
  </>
})

const signedAmount = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 0, signDisplay: 'exceptZero' })

function exchangeImpact(totals: Totals, currency: Currency, before: number, current: number) {
  const delta = currency === 'CNY'
    ? totals.JPY * (current - before) / 10000
    : totals.CNY / 100 * (10000 / current - 10000 / before)
  return Math.sign(delta) * Math.round(Math.abs(delta))
}

export function RateHistory({ snapshots, today, rate, totals, currency, refreshing, disabled, onRefresh }: {
  snapshots: Snapshot[]
  today: string
  rate: Rate | null
  totals: Totals
  currency: Currency
  refreshing: boolean
  disabled: boolean
  onRefresh: () => void
}) {
  const [history, setHistory] = useState<RatePoint[]>(() => cachedRateHistory(today))
  const [loading, setLoading] = useState(true)
  const [failed, setFailed] = useState(false)
  const pending = useRef<AbortController | null>(null)
  const loadHistory = useCallback(async (force = false) => {
    if (pending.current) return
    const controller = new AbortController()
    pending.current = controller
    const timeout = window.setTimeout(() => controller.abort(), 12000)
    setLoading(true)
    try {
      const points = await fetchRateHistory(controller.signal, new Date(), force)
      if (pending.current !== controller) return
      setHistory(previous => {
        const same = previous.length === points.length && points.every((point, index) =>
          point.day === previous[index].day && point.cny === previous[index].cny)
        return same ? previous : points
      })
      setFailed(false)
    } catch {
      if (pending.current === controller) setFailed(true)
    } finally {
      clearTimeout(timeout)
      if (pending.current === controller) {
        pending.current = null
        setLoading(false)
      }
    }
  }, [])

  // A live quote can finish before the 90-day series. Refresh each independently.
  useEffect(() => {
    const refresh = () => { if (!document.hidden && today === localDay()) void loadHistory() }
    refresh()
    const timer = window.setInterval(refresh, RATE_HISTORY_TTL)
    document.addEventListener('visibilitychange', refresh)
    window.addEventListener('online', refresh)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', refresh)
      window.removeEventListener('online', refresh)
      pending.current?.abort()
      pending.current = null
    }
  }, [today, loadHistory])

  function refreshBoth() {
    onRefresh()
    void loadHistory(true)
  }

  const onlinePoints = useMemo(() => recentRatePoints(history, today), [history, today])
  const fromSnapshots = onlinePoints.length === 0
  const points = useMemo(() => fromSnapshots ? snapshotRatePoints(snapshots, today) : onlinePoints, [fromSnapshots, snapshots, today, onlinePoints])
  const fetchedAt = rate?.fetchedAt
  const target = shiftDay(today, -30)
  const before = points.findLast(point => point.day <= target)?.cny
  const latest = points.at(-1)
  const quote = rate && (!latest || rate.date >= latest.day)
    ? { day: rate.date, cny: 10000 / rate.cnyToJpy } : latest
  const current = quote?.cny
  const impact = before && quote && quote.day > target
    ? exchangeImpact(totals, currency, before, quote.cny) : null
  return <section className="card rate-history" aria-label="近期汇率曲线">
    <div className="rate-history-heading"><h2>汇率走势</h2><button type="button" className="text-button" disabled={disabled || refreshing || loading} onClick={refreshBoth}>{refreshing || loading ? '更新中…' : '刷新'}</button></div>
    {points.length ? <RateChart points={points} /> : <p className="empty-copy" role="status">{loading ? '正在获取历史汇率…' : '暂无可用汇率记录，联网刷新后重试。'}</p>}
    <dl className="rate-comparison">
      <dt>月前汇率</dt><dd>{before ? `10,000 JPY = ${amount(before)} CNY` : '—'}</dd>
      <dt>当前汇率</dt><dd>{current ? `10,000 JPY = ${amount(current)} CNY` : '—'}</dd>
      <dt>汇兑损益</dt><dd className={moneyChangeClass(impact)}>{impact === null ? '—' : `${signedAmount.format(impact)} ${currency}`}</dd>
    </dl>
    <div className="rate-history-meta">
      {fetchedAt && <time dateTime={fetchedAt}>最新获取时间 {timeFormat.format(new Date(fetchedAt))}</time>}
      {points.length > 0 && (fromSnapshots || failed) && <span>{fromSnapshots ? '本地快照' : '暂用缓存'}</span>}
    </div>
  </section>
}
