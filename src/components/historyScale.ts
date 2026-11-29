export type AmountRange = { min: number | null; max: number | null }

const top = 16
const bottom = 200
const breakHeight = 26
const tickIntervals = 10

// All amounts, including ticks and the omitted interval, use minor currency units.
export function historyScale(ranges: AmountRange[], unit: number) {
  const valid = ranges.filter((range): range is { min: number; max: number } => range.min !== null && range.max !== null)
    .sort((a, b) => a.min - b.min)
  const min = valid.length ? Math.min(...valid.map(range => range.min)) : 0
  const max = valid.length ? Math.max(...valid.map(range => range.max)) : 0
  const variation = valid.reduce((sum, range) => sum + range.max - range.min, 0)
  const flatSpan = Math.max(Math.max(Math.abs(min), Math.abs(max)) * 0.002, unit * tickIntervals)
  const breakPadding = Math.max(variation > 0 ? variation * 0.2 : flatSpan, unit)
  const lower = valid[0]
  const upper = valid[1]
  const gap = valid.length === 2 ? upper.min - lower.max : 0
  // Only omit an empty interval when it would otherwise dominate the chart.
  const useBreak = gap > Math.max(variation, breakPadding * 6)
  const span = useBreak ? variation : max - min
  const niceStep = (raw: number, roundUp: boolean) => {
    const magnitude = 10 ** Math.floor(Math.log10(raw))
    const factors = roundUp ? [1, 2, 2.5, 5, 10] : [10, 5, 2.5, 2, 1]
    const factor = factors.find(value => roundUp ? value * magnitude >= raw : value * magnitude <= raw)!
    const scaled = factor * magnitude / unit
    return Math.max(unit, (roundUp ? Math.ceil(scaled) : Math.floor(scaled)) * unit)
  }
  let step = niceStep(Math.max((span || flatSpan) / tickIntervals, unit), true)
  const bounds = (low: number, high: number) => {
    let lowerBound = Math.max(min >= 0 ? 0 : -Infinity, Math.floor(low / step) * step)
    let upperBound = Math.ceil(high / step) * step
    // Only flat or sub-unit-sized ranges need extra room to draw distinct labels.
    const minimumIntervals = span === 0 || step === unit ? (useBreak ? tickIntervals / 2 : tickIntervals) : 1
    const extra = Math.max(0, minimumIntervals - Math.round((upperBound - lowerBound) / step))
    const below = Math.min(Math.floor(extra / 2), min >= 0 ? Math.floor(lowerBound / step) : Infinity)
    lowerBound -= below * step
    upperBound += (extra - below) * step
    return { min: lowerBound, max: upperBound }
  }
  const axisBands = () => {
    if (useBreak) {
      const low = bounds(lower.min, lower.max)
      const high = bounds(upper.min, upper.max)
      if (high.min - low.max > step * 2) return [low, high]
    }
    return [bounds(min, max)]
  }
  let bands = axisBands()
  const countTicks = () => bands.reduce((count, band) => count + Math.round((band.max - band.min) / step) + 1, 0)
  while (countTicks() < tickIntervals && step > unit) {
    step = niceStep(step * 0.99, false)
    bands = axisBands()
  }
  const omitted = bands.length === 2 ? { from: bands[0].max, to: bands[1].min } : null
  const full = { min: bands[0].min, max: bands.at(-1)!.max }
  const visibleSpan = bands.reduce((sum, band) => sum + band.max - band.min, 0)
  const pixelsPerUnit = (bottom - top - (omitted ? breakHeight : 0)) / visibleSpan
  const y = (value: number) => omitted && value >= omitted.to
    ? top + (full.max - value) * pixelsPerUnit
    : bottom - (value - full.min) * pixelsPerUnit
  const axisBreak = omitted ? { ...omitted, top: y(omitted.to), bottom: y(omitted.from) } : null
  const ticks = bands.flatMap(band => {
    const intervals = Math.round((band.max - band.min) / step)
    return Array.from({ length: intervals + 1 }, (_, index) => {
      if (index === 0) return band.min
      if (index === intervals) return band.max
      return band.min + index * step
    })
  })
  return { y, ticks, axisBreak, top, bottom }
}
