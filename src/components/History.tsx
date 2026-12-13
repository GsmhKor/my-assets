import { useId, useMemo } from 'react'
import type { Asset, Currency, HistoryPoint, Ledger, Rate, Totals } from '../domain/ledger'
import { convertedTotal, historyBetween, historyDisplayRate, money, reportedAssetTotals } from '../domain/ledger'
import { HistoryList } from './HistoryList'
import { formatMoneyChange, moneyChangeClass } from './balanceChange'
import { historyScale } from './historyScale'

const percent = (value: number) => `${value > 0 ? '+' : ''}${new Intl.NumberFormat('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(value)}%`
type ChartPoint = { x: number; y: number }

function historyChart(points: HistoryPoint[], pointTotals: Totals[], currency: Currency, today: string, currentRate?: Rate | null) {
  const amounts = points.map((point, index) => convertedTotal(pointTotals[index], currency, historyDisplayRate(point.snapshot, today, currentRate)))
  const nativeAmounts = pointTotals.map(totals => totals[currency])
  const nativeLabel = '实际资产'
  const latestTotal = amounts.at(-1)
  const latestNative = nativeAmounts.at(-1)
  const nativeShare = latestTotal != null && latestTotal !== 0 && latestNative != null
    ? `${new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 2 }).format(latestNative / latestTotal * 100)}%`
    : '—'
  const series = [
    { id: 'total', label: '总资产', amounts },
    { id: 'native', label: nativeLabel, amounts: nativeAmounts },
  ].map(item => {
    const last = item.amounts.at(-1)
    const previous = item.id === 'total' && pointTotals.length > 1
      ? convertedTotal(pointTotals[pointTotals.length - 2], currency, historyDisplayRate(points.at(-1)!.snapshot, today, currentRate))
      : item.amounts.at(-2)
    const dailyChange = previous != null && last != null ? last - previous : null
    const dailyPercent = dailyChange !== null && previous != null && previous !== 0 ? dailyChange / Math.abs(previous) * 100 : null
    const valid = item.amounts.filter((amount): amount is number => amount !== null)
    return { ...item, last, previous, dailyChange, dailyPercent,
      min: valid.length ? Math.min(...valid) : null, max: valid.length ? Math.max(...valid) : null }
  })
  const unit = currency === 'JPY' ? 1 : 100
  const { y, ticks, axisBreak, top, bottom } = historyScale(series, unit)
  const x = (index: number) => 56 + (index / Math.max(points.length - 1, 1)) * 252
  const largestTick = Math.max(...ticks.map(tick => Math.abs(tick / unit)))
  const tickDivisor = largestTick >= 100_000_000 ? 100_000_000 : largestTick >= 10_000 ? 10_000 : 1
  const significantDigits = tickDivisor > 1 ? Math.max(0, 2 - Math.floor(Math.log10(largestTick / tickDivisor))) : 0
  const tickDigits = Math.max(significantDigits, ...ticks.map(tick => {
    const fraction = (tick / unit / tickDivisor).toFixed(8).replace(/0+$/, '').split('.')[1]
    return fraction?.length ?? 0
  }))
  const tickFormat = new Intl.NumberFormat('zh-CN', { minimumFractionDigits: tickDigits, maximumFractionDigits: tickDigits })
  const tickLabel = (value: number) => `${tickFormat.format(value / unit / tickDivisor)}${tickDivisor === 100_000_000 ? '亿' : tickDivisor === 10_000 ? '万' : ''}`
  const segments = (values: (number | null)[]) => {
    const result: ChartPoint[][] = []
    let segment: ChartPoint[] = []
    values.forEach((value, index) => {
      if (value === null) {
        segment = []
        return
      }
      if (segment.length === 0) result.push(segment)
      segment.push({ x: x(index), y: y(value) })
    })
    return result
  }
  const path = (segment: ChartPoint[]) => {
    const start = `M ${segment[0].x} ${segment[0].y}`
    if (segment.length < 3) {
      return start + (segment[1] ? ` L ${segment[1].x} ${segment[1].y}` : '')
    }
    const slopes = segment.slice(1).map((point, index) =>
      (point.y - segment[index].y) / (point.x - segment[index].x))
    // Saved records are equally spaced; missing calendar days take no space.
    const tangents = segment.map((_, index) => {
      if (index === 0) return slopes[0]
      if (index === segment.length - 1) return slopes[index - 1]
      const before = slopes[index - 1]
      const after = slopes[index]
      return before * after <= 0 ? 0 : 2 * before * after / (before + after)
    })
    return start + segment.slice(1).map((point, index) => {
      const previous = segment[index]
      const step = (point.x - previous.x) / 3
      return ` C ${previous.x + step} ${previous.y + step * tangents[index]} ${point.x - step} ${point.y - step * tangents[index + 1]} ${point.x} ${point.y}`
    }).join('')
  }
  const area = (segment: ChartPoint[], linePath: string) => {
    const first = segment[0]
    const last = segment.at(-1)!
    const bandTop = axisBreak && first.y >= axisBreak.bottom ? axisBreak.bottom : top
    const bandBottom = axisBreak && first.y <= axisBreak.top ? axisBreak.top : bottom
    const baseline = Math.max(bandTop, Math.min(bandBottom, y(0)))
    return `${linePath} L ${last.x} ${baseline} L ${first.x} ${baseline} Z`
  }
  const chartSeries = series.map(item => {
    const paths = segments(item.amounts).map(segment => ({ segment, line: path(segment) }))
    return {
      id: item.id,
      line: paths.map(item => item.line).join(' '),
      fills: item.id === 'total' ? paths.filter(({ segment }) => segment.length > 1).map(({ segment, line }) => area(segment, line)) : [],
      markers: paths.filter(({ segment }, index) => segment.length === 1 || index === paths.length - 1).map(({ segment }) => segment.at(-1)!),
    }
  })
  return { amounts, nativeLabel, nativeShare, series, y, ticks, axisBreak, top, bottom, tickLabel, chartSeries }
}

export function History({ ledger, currency, today, currentRate, onCorrect, onReset, busy = false }: { ledger: Ledger; currency: Currency; today: string; currentRate?: Rate | null; onCorrect: (day: string, asset: Asset) => void; onReset: () => void; busy?: boolean }) {
  const fillId = `${useId()}-history-fill`
  const from = ledger.snapshots[0]?.day ?? today
  const points = useMemo(() => historyBetween(ledger.snapshots, from, today), [ledger.snapshots, from, today])
  const pointTotals = useMemo(() => points.map(point => reportedAssetTotals(point.snapshot.totals, point.snapshot.assets)), [points])
  const { amounts, nativeLabel, nativeShare, series, y, ticks, axisBreak, top, bottom, tickLabel, chartSeries } = useMemo(
    () => historyChart(points, pointTotals, currency, today, currentRate),
    [points, pointTotals, currency, today, currentRate],
  )
  return <>
    <div className="section-heading"><h1>资产日历</h1><button type="button" className="text-button history-reset" onClick={onReset} disabled={busy || points.length === 0}>重置</button></div>
    <section className="card history-chart"><h2>每日资产变化 · {currency}</h2>
      {points.length ? <>
        <div className="history-summaries">
        {series.map(item => <section className="history-series" aria-label={item.label} key={item.id}>
            <div className="history-series-heading"><h3><i className={`chart-swatch chart-swatch-${item.id}`} aria-hidden="true" /><span>{item.label}{item.id === 'native' && <span title="占当日同币种折算总资产的比例">({nativeShare})</span>}</span></h3><strong className={`money${item.last != null && item.last < 0 ? ' negative' : ''}`}>{money(item.last ?? null, currency, 0)}</strong></div>
            <p className="chart-change"><span>较上次记录</span><span className="chart-change-values"><strong className={`money${moneyChangeClass(item.dailyChange)}`}>{item.previous === undefined ? '暂无可比记录' : formatMoneyChange(item.dailyChange, currency, { showCurrency: false })}</strong>{item.dailyPercent !== null && <span className={`money${moneyChangeClass(item.dailyChange)}`}>（{percent(item.dailyPercent)}）</span>}{item.previous === 0 && item.dailyChange !== null && <span title="上次余额为 0，无法计算变化百分比">（上次余额为 0）</span>}</span></p>
            <div className="chart-labels"><span className={item.max !== null && item.max < 0 ? 'negative' : undefined}>最高 {money(item.max, currency, 0)}</span><span className={item.min !== null && item.min < 0 ? 'negative' : undefined}>最低 {money(item.min, currency, 0)}</span></div>
          </section>
        )}
        </div>
        <svg viewBox="0 0 320 220" role="img" aria-label={`${from} 至 ${today} 总资产与${nativeLabel}金额走势，共用 ${currency} 金额刻度${axisBreak ? `，省略 ${money(axisBreak.from, currency)} 至 ${money(axisBreak.to, currency)} 的无数据区间，上下刻度等比例` : ''}，详细金额见下方日期列表`}>
          <defs>
            <linearGradient id={fillId} gradientUnits="userSpaceOnUse" x1="0" y1={top} x2="0" y2={bottom}>
              <stop offset="0%" className="chart-area-start" />
              <stop offset="55%" className="chart-area-middle" />
              <stop offset="100%" className="chart-area-end" />
            </linearGradient>
          </defs>
          <g aria-hidden="true">
            {chartSeries[0].fills.map((fill, index) => <path key={index} d={fill} className="chart-area" fill={`url(#${fillId})`} />)}
          </g>
          {ticks.map(tick => <g key={tick}>
            <path d={`M56 ${y(tick)}H308`} className={tick === 0 ? 'chart-zero' : 'chart-axis'} />
            <text x="48" y={y(tick)} dy="0.35em" textAnchor="end" className="chart-tick"><title>{money(tick, currency)}</title>{tickLabel(tick)}</text>
          </g>)}
          <path d={axisBreak ? `M56 ${top}V${axisBreak.top} M56 ${axisBreak.bottom}V${bottom}` : `M56 ${top}V${bottom}`} className="chart-axis" />
          {axisBreak && <g className="chart-break">
            <title>{`省略 ${money(axisBreak.from, currency)} 至 ${money(axisBreak.to, currency)} 的无数据区间，上下刻度等比例`}</title>
            <path d={`M56 ${axisBreak.top + 4}V${axisBreak.bottom - 4}`} />
          </g>}
          {chartSeries.slice().reverse().map(item => <g key={item.id}>
            <path d={item.line} className={`chart-line chart-line-${item.id}`} />
            {item.markers.map((point, index) => <circle key={index} cx={point.x} cy={point.y} r={2.5} className={`chart-point chart-point-${item.id}`} />)}
          </g>)}
        </svg>
        {amounts.some(amount => amount === null) && <p className="small muted chart-note">缺少汇率的日期不绘制折算总资产数据，实际余额不受影响。</p>}
      </> : <p className="empty-copy">还没有资产记录。首次保存后会从记录当天开始展示历史。</p>}
    </section>
    <HistoryList points={points} currency={currency} today={today} currentRate={currentRate} onCorrect={onCorrect} busy={busy} />
  </>
}
