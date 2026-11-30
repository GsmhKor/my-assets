import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { createElement } from 'react'
import type { ComponentType } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createServer } from 'vite'
import type { ViteDevServer } from 'vite'
import type { Asset, Currency, Ledger, Rate, Snapshot, Totals } from '../src/domain/ledger.ts'
import { money } from '../src/domain/ledger.ts'
import { historyScale } from '../src/components/historyScale.ts'

let server: ViteDevServer
let History: ComponentType<{ ledger: Ledger; currency: Currency; today: string; currentRate?: Rate | null; onCorrect: (day: string, asset: Asset) => void; onReset: () => void; busy?: boolean }>
let AssetEditor: typeof import('../src/components/AssetEditor.tsx').AssetEditor
let HistoryDay: typeof import('../src/components/HistoryList.tsx').HistoryDay
before(async () => {
  server = await createServer({ server: { middlewareMode: true, hmr: false, ws: false, watch: null }, appType: 'custom' })
  History = (await server.ssrLoadModule('/src/components/History.tsx')).History
  AssetEditor = (await server.ssrLoadModule('/src/components/AssetEditor.tsx')).AssetEditor
  HistoryDay = (await server.ssrLoadModule('/src/components/HistoryList.tsx')).HistoryDay
})
after(async () => { await server?.close() })

const rate: Rate = { cnyToJpy: 20, date: '2026-09-16', fetchedAt: '2026-09-16T00:00:00Z', source: 'Frankfurter' }
const snapshot = (day: string, totals: Totals, savedRate: Rate | null = { ...rate, date: day }): Snapshot => ({ day, savedAt: day + 'T00:00:00Z', assets: [], totals, rate: savedRate })
const render = (snapshots: Snapshot[], currency: Currency = 'JPY', currentRate?: Rate | null) => renderToStaticMarkup(createElement(History, {
  ledger: { revision: 1, assets: [], snapshots }, currency, today: '2026-09-18', currentRate, onCorrect: () => {}, onReset: () => {},
}))
const panels = (html: string) => [...html.matchAll(/<section class="history-series"[^>]*>(.*?)<\/section>/gs)].map(match => match[1])
const areas = (html: string) => [...html.matchAll(/<path d="([^"]*)" class="chart-area"/g)].map(match => match[1])
const line = (html: string, id: string) => html.match(new RegExp('d="([^"]*)" class="chart-line chart-line-' + id + '"'))?.[1]
const curvePoints = (html: string, id: string) => [...(line(html, id) ?? '').matchAll(/[MLC]\s+([^MLC]+)/g)]
  .map(match => {
    const coordinates = match[1].trim().split(/\s+/).map(Number)
    return { x: coordinates.at(-2)!, y: coordinates.at(-1)! }
  })

test('history skips unsaved days, spaces saved records equally, and hides x-axis dates', () => {
  const html = render([
    snapshot('2026-09-10', { JPY: 100, CNY: 0 }),
    snapshot('2026-09-12', { JPY: 200, CNY: 0 }),
    snapshot('2026-09-17', { JPY: 300, CNY: 0 }),
  ])
  for (const id of ['total', 'native']) {
    assert.deepEqual(curvePoints(html, id).map(point => point.x), [56, 182, 308])
  }
  assert.ok(!html.includes('共 3 天'))
  assert.ok(!html.includes('总资产（折算）'))
  assert.match(html, /<button type="button" class="text-button history-reset">重置<\/button>/)
  assert.ok(html.includes('较上次记录'))
  assert.ok(!html.includes('较昨日变化'))
  assert.ok(panels(html)[0].includes('>+ 100</strong>'))
  assert.ok(panels(html)[0].includes('+50.00%'))
  assert.ok(!html.includes('沿用'))
  assert.ok(!html.includes('history-dates'))
  const svgContent = html.match(/<svg viewBox="0 0 320 220"[^>]*>(.*?)<\/svg>/s)?.[1]
  assert.ok(svgContent)
  assert.ok(!/2026-\d{2}-\d{2}/.test(svgContent))
  const cards = [...html.matchAll(/<details\b[^>]*>(.*?)<\/details>/gs)].map(match => match[1])
  assert.deepEqual(cards.map(card => card.match(/<strong>(\d{4}-\d{2}-\d{2})/)?.[1]), ['2026-09-17', '2026-09-12', '2026-09-10'])
  const single = render([snapshot('2026-09-10', { JPY: 100, CNY: 0 })])
  assert.equal(curvePoints(single, 'total').length, 1)
  assert.ok(panels(single)[0].includes('暂无可比记录'))
  assert.match(render([]), /class="text-button history-reset" disabled=""/)
})

test('today history chart, card and details use the same current rate as home while older snapshots keep saved rates', () => {
  const currentRate = { ...rate, cnyToJpy: 21 }
  const snapshots = [
    snapshot('2026-09-17', { JPY: 20_000, CNY: 50_000 }),
    snapshot('2026-09-18', { JPY: 21_000, CNY: 100_000 }),
  ]
  const html = render(snapshots, 'CNY', currentRate)
  const currentAmount = money(200_000, 'CNY', 0)
  assert.ok(panels(html)[0].includes(currentAmount))
  assert.ok(html.includes(`<small>总资产</small><span class="money"`))
  assert.ok(!html.includes('总资产（折算）'))
  const todayDetail = renderToStaticMarkup(createElement(HistoryDay, {
    point: { day: '2026-09-18', snapshot: snapshots[1] }, previous: snapshots[0],
    currency: 'CNY', today: '2026-09-18', currentRate, onCorrect: () => {}, onToggle: () => {}, open: true, busy: false,
  }))
  assert.ok(todayDetail.includes(currentAmount))
  assert.ok(todayDetail.includes('当前汇率'))
  assert.ok(todayDetail.includes('1 CNY = 21.00 JPY'))
  const oldDetail = renderToStaticMarkup(createElement(HistoryDay, {
    point: { day: '2026-09-17', snapshot: snapshots[0] },
    currency: 'CNY', today: '2026-09-18', currentRate, onCorrect: () => {}, onToggle: () => {}, open: true, busy: false,
  }))
  assert.ok(oldDetail.includes('快照汇率'))
  assert.ok(oldDetail.includes('1 CNY = 20.00 JPY'))
  assert.ok(oldDetail.includes(money(150_000, 'CNY', 0)))
})

test('both chart series and history details include investment cash and loans but exclude investment capital', () => {
  const asset = (id: string, source: string, amountMinor: number): Asset => ({
    id, source, currency: 'CNY', amountMinor, updatedDay: '2026-09-17', updatedAt: '2026-09-17T00:00:00Z',
  })
  const firstAssets = [asset('capital', '投资本金', 10000), asset('cash', '投资现金', 12000), asset('lent', '投资现金账户', 4000), asset('regular', '银行账户', 3000)]
  const secondAssets = [firstAssets[0], asset('cash', '投资现金', 18000), firstAssets[2], firstAssets[3]]
  const html = render([
    { ...snapshot('2026-09-17', { JPY: 0, CNY: 29000 }), assets: firstAssets },
    { ...snapshot('2026-09-18', { JPY: 0, CNY: 35000 }), assets: secondAssets },
  ], 'CNY')
  assert.equal(curvePoints(html, 'total').length, 2)
  assert.ok(curvePoints(html, 'total')[0].y > curvePoints(html, 'total')[1].y)
  assert.deepEqual(curvePoints(html, 'native'), curvePoints(html, 'total'))
  for (const panel of panels(html)) {
    assert.ok(panel.includes(money(25000, 'CNY', 0)))
    assert.ok(panel.includes('>+ 60</strong>'))
  }
  const detail = renderToStaticMarkup(createElement(HistoryDay, {
    point: { day: '2026-09-18', snapshot: { ...snapshot('2026-09-18', { JPY: 0, CNY: 35000 }), assets: secondAssets } },
    currency: 'CNY', today: '2026-09-18', onCorrect: () => {}, onToggle: () => {}, open: true, busy: false,
  }))
  assert.ok(detail.includes('投资本金'))
  assert.ok(detail.includes('投资现金'))
  assert.ok(detail.includes('投资现金账户'))
  assert.ok(detail.includes(`class="money">${money(25000, 'CNY', 0)}</span>`))
})

test('both currencies use actual amounts, with daily changes above a single chart', () => {
  for (const currency of ['JPY', 'CNY'] as const) {
    const totals = currency === 'JPY' ? [{ JPY: 50, CNY: 250 }, { JPY: 51, CNY: 260 }] : [{ JPY: 1000, CNY: 5000 }, { JPY: 1040, CNY: 5100 }]
    const html = render([snapshot('2026-09-17', totals[0]), snapshot('2026-09-18', totals[1])], currency)
    assert.equal((html.match(/<svg viewBox="0 0 320 220"/g) ?? []).length, 1)
    const total = curvePoints(html, 'total')
    const native = curvePoints(html, 'native')
    assert.deepEqual(total.map(point => point.x), native.map(point => point.x))
    assert.ok(total.every((point, index) => point.y < native[index].y))
    assert.ok(Math.abs((total[0].y - total[1].y) / (native[0].y - native[1].y) - 3) < 1e-10)
    assert.ok(html.includes('class="chart-break"'))
    assert.ok(!html.includes('省略无数据区间 · 等比例'))
    assert.ok(html.indexOf('实际') < html.indexOf('<svg'))
    assert.ok(html.indexOf('+2.00%') < html.indexOf('<svg'))
    assert.ok(!html.includes('较起点'))
    const stats = panels(html)
    assert.ok(html.indexOf('最高 ') < html.indexOf('<svg'))
    const unit = currency === 'JPY' ? 1 : 100
    assert.equal(stats.length, 2)
    for (const [index, [min, max, percentage]] of [[100, 103, 3], [50, 51, 2]].entries()) {
      assert.ok(stats[index].includes('最高 ' + money(max * unit, currency)))
      assert.ok(stats[index].includes('最低 ' + money(min * unit, currency)))
      assert.ok(stats[index].includes(`>+ ${max - min}</strong>`))
      assert.ok(stats[index].includes('+' + percentage.toFixed(2) + '%'))
    }
  }
})

test('a transfer into investment cash does not change the reported historical balance at the comparison rate', () => {
  const cash: Asset = { id: 'cash', source: '投资现金', currency: 'CNY', amountMinor: 99_000, updatedDay: '2026-09-18', updatedAt: '2026-09-18T00:00:00Z' }
  const snapshots = [
    snapshot('2026-09-17', { JPY: 20000, CNY: 1_000_000 }),
    { ...snapshot('2026-09-18', { JPY: 20000, CNY: 901_000 + cash.amountMinor }, { ...rate, date: '2026-09-18', cnyToJpy: 21 }), assets: [cash] },
  ]
  const html = render(snapshots, 'CNY')
  assert.ok(panels(html)[0].includes('class="chart-change-values"><strong class="money">0</strong>'))
  const detail = renderToStaticMarkup(createElement(HistoryDay, {
    point: { day: '2026-09-18', snapshot: snapshots[1] }, previous: snapshots[0],
    currency: 'CNY', today: '2026-09-18', onCorrect: () => {}, onToggle: () => {}, open: true, busy: false,
  }))
  assert.ok(detail.includes('总资产 <span class="money">0</span>'))
})

test('past dates never borrow a current or earlier quote when their own daily quote is missing', () => {
  for (const date of ['2026-09-16', '2026-09-18']) {
    const saved = snapshot('2026-09-17', { JPY: 1000, CNY: 10000 }, { ...rate, date })
    const currentRate = { ...rate, date: '2026-09-18', cnyToJpy: 25 }
    const html = render([saved], 'JPY', currentRate)
    assert.equal(curvePoints(html, 'total').length, 0)
    assert.equal(curvePoints(html, 'native').length, 1)
    const detail = renderToStaticMarkup(createElement(HistoryDay, {
      point: { day: saved.day, snapshot: saved }, currency: 'JPY', today: '2026-09-18', currentRate,
      onCorrect: () => {}, onToggle: () => {}, open: true, busy: false,
    }))
    assert.ok(detail.includes('待汇率'))
    assert.ok(detail.includes('此快照没有当日报价'))
    assert.ok(!detail.includes('1 CNY ='))
  }
})

test('native share uses the latest total converted into the selected currency', () => {
  const snapshots = [snapshot('2026-09-17', { JPY: 500, CNY: 2500 }), snapshot('2026-09-18', { JPY: 200, CNY: 4000 })]
  const heading = (html: string) => panels(html)[1].match(/<h3>(.*?)<\/h3>/s)?.[1].replace(/<[^>]+>/g, '')
  assert.equal(heading(render(snapshots, 'JPY')), '实际资产(20%)')
  assert.equal(heading(render(snapshots, 'CNY')), '实际资产(80%)')
  assert.equal(heading(render([snapshot('2026-09-18', { JPY: 100, CNY: 1000 })])), '实际资产(33.33%)')
  assert.equal(heading(render([snapshot('2026-09-18', { JPY: 0, CNY: 1000 })])), '实际资产(0%)')
  for (const saved of [snapshot('2026-09-18', { JPY: 200, CNY: -1000 }), snapshot('2026-09-18', { JPY: 200, CNY: 1000 }, null)]) {
    assert.equal(heading(render([saved])), '实际资产(—)')
  }
})

test('equal percentage changes retain different amount heights and absolute slopes', () => {
  const html = render([snapshot('2026-09-17', { JPY: 100000, CNY: 4500000 }), snapshot('2026-09-18', { JPY: 101000, CNY: 4545000 })])
  const total = curvePoints(html, 'total')
  const native = curvePoints(html, 'native')
  assert.ok(total.every((point, index) => point.y < native[index].y))
  assert.ok(Math.abs((total[0].y - total[1].y) / (native[0].y - native[1].y) - 10) < 1e-10)
})

test('a missing initial rate leaves later available total amounts visible', () => {
  const html = render([snapshot('2026-09-17', { JPY: 100, CNY: 10000 }, null), snapshot('2026-09-18', { JPY: 200, CNY: 10000 })])
  assert.equal(curvePoints(html, 'total').length, 1)
  assert.equal(curvePoints(html, 'total')[0].x, curvePoints(html, 'native')[1].x)
  assert.equal(curvePoints(html, 'native').length, 2)
  assert.match(panels(html)[0], /class="chart-change-values"><strong class="money money-up">\+ 100<\/strong>/)
  assert.ok(html.includes('缺少汇率的日期不绘制折算总资产数据'))
  const missing = render([snapshot('2026-09-18', { JPY: 100, CNY: 10000 }, null)])
  assert.equal(line(missing, 'total'), '')
  assert.equal(curvePoints(missing, 'native').length, 1)
  assert.ok(!missing.includes('class="chart-break"'))
})

test('missing middle rates leave gaps and do not interrupt the native line', () => {
  const html = render([snapshot('2026-09-16', { JPY: 100, CNY: 10000 }), snapshot('2026-09-17', { JPY: 100, CNY: 10000 }, null), snapshot('2026-09-18', { JPY: 200, CNY: 10000 })])
  assert.equal((line(html, 'total')?.match(/M/g) ?? []).length, 2)
  assert.ok(!line(html, 'total')?.includes('L'))
  assert.equal((line(html, 'native')?.match(/C/g) ?? []).length, 2)
  assert.equal(areas(html).length, 0)
  assert.equal((html.match(/class="chart-point chart-point-total"/g) ?? []).length, 2)
})

test('gradient fill remains inside each contiguous data segment and its visible axis band', () => {
  const snapshots = [
    snapshot('2026-09-14', { JPY: 100, CNY: 10000 }),
    snapshot('2026-09-15', { JPY: 110, CNY: 10000 }),
    snapshot('2026-09-16', { JPY: 120, CNY: 10000 }, null),
    snapshot('2026-09-17', { JPY: 130, CNY: 10000 }),
    snapshot('2026-09-18', { JPY: 140, CNY: 10000 }),
  ]
  const html = render(snapshots)
  const fill = areas(html)
  assert.equal(fill.length, 2)
  const gap = historyScale([{ min: 2100, max: 2140 }, { min: 100, max: 140 }], 1).axisBreak
  assert.ok(gap)
  for (const [index, d] of fill.entries()) {
    const vertices = [...d.matchAll(/[ML]\s+([\d.e+-]+)\s+([\d.e+-]+)/g)].map(match => ({ x: Number(match[1]), y: Number(match[2]) }))
    assert.equal(vertices[0].x, index === 0 ? 56 : 245)
    assert.equal(vertices[1].x, index === 0 ? 119 : 308)
    assert.ok(vertices.every(vertex => vertex.y <= gap.top + 1e-10))
    assert.equal(vertices.at(-1)!.y, gap.top)
    assert.ok(d.endsWith(' Z'))
  }
  const negative = render([snapshot('2026-09-17', { JPY: -100, CNY: 0 }), snapshot('2026-09-18', { JPY: -50, CNY: 0 })])
  assert.ok(areas(negative)[0].endsWith(' L 308 16 L 56 16 Z'))
})

test('zero balances are plotted without inventing a daily percentage', () => {
  const html = render([snapshot('2026-09-17', { JPY: 0, CNY: 10000 }), snapshot('2026-09-18', { JPY: 100, CNY: 10000 })])
  assert.equal(curvePoints(html, 'native').length, 2)
  assert.ok(line(html, 'total')?.includes('L'))
  const native = panels(html)[1]
  assert.ok(native.includes('上次余额为 0'))
  assert.ok(!native.match(/<p class="chart-change">(.*?)<\/p>/s)?.[1].includes('%'))
  assert.ok(native.includes('>+ 100</strong>'))
  const zero = render([snapshot('2026-09-18', { JPY: 0, CNY: 0 })])
  assert.equal(curvePoints(zero, 'total').length, 1)
  assert.deepEqual(curvePoints(zero, 'total'), curvePoints(zero, 'native'))
  assert.ok(!/NaN|Infinity/.test(zero))
})

test('negative balances, flat balances and single days retain true amount ordering', () => {
  const improved = render([snapshot('2026-09-17', { JPY: -100, CNY: 0 }), snapshot('2026-09-18', { JPY: -50, CNY: 0 })])
  assert.ok(curvePoints(improved, 'total')[0].y > curvePoints(improved, 'total')[1].y)
  assert.ok(improved.includes('+50.00%'))
  const declined = render([snapshot('2026-09-17', { JPY: 100, CNY: 0 }), snapshot('2026-09-18', { JPY: 90, CNY: 0 })])
  assert.ok(curvePoints(declined, 'total')[0].y < curvePoints(declined, 'total')[1].y)
  assert.ok(declined.includes('-10.00%'))
  const flat = render([snapshot('2026-09-17', { JPY: 100, CNY: 0 }), snapshot('2026-09-18', { JPY: 100, CNY: 0 })])
  assert.equal(curvePoints(flat, 'total')[0].y, curvePoints(flat, 'total')[1].y)
  assert.equal(line(flat, 'total'), line(flat, 'native'))
  assert.ok(!flat.includes('class="chart-break"'))
  assert.ok(flat.includes('0.00%'))
  const single = render([snapshot('2026-09-18', { JPY: 100, CNY: 0 })])
  assert.equal(curvePoints(single, 'total').length, 1)
  assert.ok(!/NaN|Infinity/.test(single))
  assert.equal(panels(render([])).length, 0)
  const debt = render([snapshot('2026-09-17', { JPY: 2000, CNY: -1000 }), snapshot('2026-09-18', { JPY: 2100, CNY: -1000 })])
  assert.ok(curvePoints(debt, 'total').every((point, index) => point.y > curvePoints(debt, 'native')[index].y))
})

test('broken amount axis omits only empty space and preserves the same money scale in both bands', () => {
  for (const unit of [1, 100]) {
    const low = { min: 1750000 * unit, max: 1850000 * unit }
    const high = { min: 6800000 * unit, max: 6950000 * unit }
    const scale = historyScale([high, low], unit)
    const gap = scale.axisBreak
    assert.ok(gap)
    assert.ok(gap.from >= low.max && gap.to <= high.min)
    assert.ok(Math.abs(gap.bottom - gap.top - 26) < 1e-10)
    assert.ok(Math.abs((scale.y(low.min) - scale.y(low.max)) / (scale.y(high.min) - scale.y(high.max)) - 2 / 3) < 1e-10)
    assert.ok(scale.y(high.min) < scale.y(low.max))
    for (const value of [low.min, low.max, high.min, high.max, ...scale.ticks]) {
      const position = scale.y(value)
      assert.ok(position >= scale.top - 1e-10 && position <= scale.bottom + 1e-10)
      assert.ok(position <= gap.top + 1e-10 || position >= gap.bottom - 1e-10)
    }
  }
})

test('overlapping, touching and nearby amount ranges use a continuous common axis', () => {
  for (const second of [{ min: 150, max: 300 }, { min: 200, max: 300 }, { min: 210, max: 300 }]) {
    const scale = historyScale([{ min: 100, max: 200 }, second], 1)
    assert.equal(scale.axisBreak, null)
    assert.ok(Math.abs((scale.y(100) - scale.y(200)) - (scale.y(200) - scale.y(300))) < 1e-10)
  }
  const crossing = render([snapshot('2026-09-17', { JPY: 100, CNY: 100 }), snapshot('2026-09-18', { JPY: 110, CNY: -100 })])
  assert.ok(!crossing.includes('class="chart-break"'))
  assert.ok(curvePoints(crossing, 'total')[0].y < curvePoints(crossing, 'native')[0].y)
  assert.ok(curvePoints(crossing, 'total')[1].y > curvePoints(crossing, 'native')[1].y)
})

test('at least ten amount ticks are rendered on continuous and broken axes', () => {
  const regular = historyScale([{ min: 100, max: 200 }], 1)
  assert.ok(regular.ticks.length >= 10)
  const split = historyScale([{ min: 1750000, max: 1850000 }, { min: 6800000, max: 6950000 }], 1)
  assert.ok(split.ticks.length >= 10)
  const gap = split.axisBreak
  assert.ok(gap)
  assert.ok(split.ticks.some(value => value > split.ticks[0] && value < gap.from))
  assert.ok(split.ticks.some(value => value > gap.to && value < split.ticks.at(-1)!))
  assert.ok(split.ticks.every(value => value <= gap.from || value >= gap.to))
  for (const snapshots of [
    [snapshot('2026-09-17', { JPY: 100, CNY: 0 }), snapshot('2026-09-18', { JPY: 200, CNY: 0 })],
    [snapshot('2026-09-17', { JPY: 100, CNY: 10000 }), snapshot('2026-09-18', { JPY: 200, CNY: 10000 })],
  ]) {
    assert.ok((render(snapshots).match(/class="chart-tick"/g) ?? []).length >= 10)
  }
})

test('nonnegative assets never acquire negative axis ticks from padding', () => {
  for (const unit of [1, 100]) {
    for (const ranges of [[{ min: 0, max: 0 }], [{ min: 0, max: 100 * unit }], [{ min: unit, max: 2 * unit }], [{ min: 0, max: 0 }, { min: 1000000 * unit, max: 1500000 * unit }]]) {
      const scale = historyScale(ranges, unit)
      assert.ok(scale.ticks.length >= 10)
      assert.ok(scale.ticks.every(value => value >= 0))
      assert.ok(scale.y(0) >= scale.y(ranges[0].max))
    }
  }
  const actualNegative = historyScale([{ min: -100, max: 50 }], 1)
  assert.ok(actualNegative.ticks.some(value => value < 0))
})

test('axis bounds stay within one tick of the observed asset extremes', () => {
  for (const [ranges, unit] of [
    [[{ min: 1827878, max: 2651936 }, { min: 1573000, max: 1855789 }], 1],
    [[{ min: 7628600, max: 11095500 }, { min: 33400, max: 3440700 }], 100],
  ] as const) {
    const scale = historyScale([...ranges], unit)
    const min = Math.min(...ranges.map(range => range.min))
    const max = Math.max(...ranges.map(range => range.max))
    assert.ok(scale.ticks.length >= 10)
    assert.ok(scale.ticks.filter(value => value < min).length <= 1)
    assert.ok(scale.ticks.filter(value => value > max).length <= 1)
    assert.ok((max - min) / (scale.ticks.at(-1)! - scale.ticks[0]) >= .85)
  }
})

test('all axis labels use the same unit and fixed decimal precision', () => {
  const html = render([
    snapshot('2026-09-17', { JPY: 0, CNY: 13500000 }),
    snapshot('2026-09-18', { JPY: 0, CNY: 15000000 }),
  ], 'CNY')
  const labels = [...html.matchAll(/class="chart-tick"><title>[^<]*<\/title>([^<]+)<\/text>/g)].map(match => match[1])
  assert.ok(labels.includes('15.0万'))
  assert.ok(labels.includes('13.5万'))
  assert.ok(labels.every(label => /^\d+\.\d万$/.test(label)))
})

test('whole-wan axes omit redundant decimals while fine intervals remain distinguishable', () => {
  const labels = (html: string) => [...html.matchAll(/class="chart-tick"><title>[^<]*<\/title>([^<]+)<\/text>/g)].map(match => match[1])
  const whole = labels(render([
    snapshot('2026-09-17', { JPY: 1500000, CNY: 0 }),
    snapshot('2026-09-18', { JPY: 2700000, CNY: 0 }),
  ]))
  assert.ok(whole.includes('150万'))
  assert.ok(whole.includes('270万'))
  assert.ok(whole.every(label => /^\d+万$/.test(label)))
  const fine = labels(render([
    snapshot('2026-09-17', { JPY: 1800000, CNY: 0 }),
    snapshot('2026-09-18', { JPY: 1801000, CNY: 0 }),
  ]))
  assert.equal(new Set(fine).size, fine.length)
  assert.ok(fine.includes('180.00万'))
  assert.ok(fine.includes('180.10万'))
})

test('empty, constant, negative and very large amount ranges produce finite distinct ticks', () => {
  for (const ranges of [[], [{ min: null, max: null }], [{ min: 0, max: 0 }], [{ min: -200, max: -100 }, { min: 1000, max: 1000 }], [{ min: 1800000, max: 1800000 }, { min: 6900000, max: 6900000 }], [{ min: 1, max: 2 }, { min: 9e15 - 10, max: 9e15 }]]) {
    const scale = historyScale(ranges, 1)
    assert.ok(scale.ticks.length >= 10)
    assert.equal(new Set(scale.ticks).size, scale.ticks.length)
    for (const value of scale.ticks) assert.ok(Number.isFinite(scale.y(value)))
    for (const range of ranges) {
      if (range.min === null || range.max === null) continue
      assert.ok(scale.y(range.min) >= scale.y(range.max))
      assert.ok(scale.y(range.min) <= scale.bottom + 1e-10)
      assert.ok(scale.y(range.max) >= scale.top - 1e-10)
    }
  }
})

test('history offers snapshot correction with the actual saved date but no update-today action', () => {
  const asset: Asset = { id: 'one', source: '银行账户', currency: 'JPY', amountMinor: 100, updatedDay: '2026-09-17', updatedAt: '2026-09-18T00:00:00Z' }
  const saved = { ...snapshot('2026-09-17', { JPY: 100, CNY: 0 }), assets: [asset] }
  const renderDay = (day: string, open: boolean, busy = false) => renderToStaticMarkup(createElement(HistoryDay, {
    point: { day, snapshot: saved }, currency: 'JPY', today: '2026-09-18', onCorrect: () => {}, onToggle: () => {}, open, busy,
  }))
  const closed = renderDay('2026-09-17', false)
  assert.ok(!closed.includes('银行账户'))
  assert.ok(!closed.includes('day-detail'))
  const html = renderDay('2026-09-17', true)
  assert.ok(html.includes('银行账户'))
  assert.ok(html.includes(money(100, 'JPY')))
  assert.ok(!html.includes('更新为今日余额'))
  assert.ok(html.includes('修改历史金额'))
  assert.ok(html.includes('修改 2026-09-17 快照'))
  assert.ok(!html.includes('修改 2026-09-18 快照'))
  const disabled = renderDay('2026-09-17', true, true)
  assert.match(disabled, /class="text-button" disabled=""/)
})

test('history initially mounts only the latest three days while keeping the full chart and earlier comparison', () => {
  const html = render([
    snapshot('2026-09-10', { JPY: 50, CNY: 0 }),
    snapshot('2026-09-12', { JPY: 75, CNY: 0 }),
    snapshot('2026-09-14', { JPY: 100, CNY: 0 }),
    snapshot('2026-09-16', { JPY: 150, CNY: 0 }),
  ])
  const cards = [...html.matchAll(/<details\b[^>]*>(.*?)<\/details>/gs)].map(match => match[1])
  assert.equal(cards.length, 3)
  assert.deepEqual(cards.map(card => card.match(/<strong>(\d{4}-\d{2}-\d{2})/)?.[1]), ['2026-09-16', '2026-09-14', '2026-09-12'])
  assert.ok(cards[2].includes('较 2026-09-10 + 25 JPY'))
  assert.equal(curvePoints(html, 'total').length, 4)
  assert.ok(html.includes('展开全部历史'))
  assert.ok(html.includes('aria-expanded="false"'))
  assert.ok(!html.includes('day-detail'))
  assert.ok(!render([snapshot('2026-09-16', { JPY: 100, CNY: 0 })]).includes('展开全部历史'))
  assert.ok(!render([]).includes('展开全部历史'))
})

test('snapshot editor locks source and currency and explains affected dates and current balance effects', () => {
  const asset: Asset = { id: 'one', source: '银行账户', currency: 'JPY', amountMinor: 100, updatedDay: '2026-09-17', updatedAt: '2026-09-17T00:00:00Z' }
  for (const affectsCurrent of [true, false]) {
    const html = renderToStaticMarkup(createElement(AssetEditor, {
      asset, history: { day: '2026-09-17', affectsCurrent }, currency: 'CNY',
      onClose: () => {}, onSave: async () => {}, onDelete: async () => {},
    }))
    assert.ok(html.includes('2026-09-17 的余额'))
    assert.ok(!html.includes('沿用'))
    assert.ok(html.includes('readOnly=""'))
    assert.equal((html.match(/type="button" disabled="" aria-pressed/g) ?? []).length, 2)
    assert.ok(html.includes('保存历史修正'))
    assert.ok(!html.includes('保存今日余额'))
    assert.ok(!html.includes('删除这条资产'))
    assert.ok(html.includes(affectsCurrent ? '当前资产余额也会同步修正' : '当前资产余额保持不变'))
  }
})
