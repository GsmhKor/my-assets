export type GoldSide = 'buy' | 'sell'

export type GoldTrade = {
  id: string
  day: string
  side?: GoldSide
  unitPrice: number
  grams: number
  amountFen: number
  receivedYuan?: number
}

const weightTolerance = 1e-9

export function goldSaleFee(amountFen: number) {
  return Math.round(amountFen / 250)
}

export function goldSaleProceedsFen(trade: GoldTrade) {
  return trade.receivedYuan === undefined ? trade.amountFen - goldSaleFee(trade.amountFen) : trade.receivedYuan * 100
}

export function summarizeGoldTrades(records: readonly GoldTrade[]) {
  let grams = 0
  let costFen = 0
  let realizedFen = 0
  let salesWithoutCost = 0
  const sales = new Map<string, { profitFen: number } | { gramsWithoutCost: number }>()

  for (let index = records.length - 1; index >= 0; index--) {
    const trade = records[index]
    if (trade.side !== 'sell') {
      // Older buy records have no side and may contain a fee that was never charged.
      grams += trade.grams
      costFen += trade.amountFen
      continue
    }
    const remaining = grams - trade.grams
    if (remaining < -weightTolerance) {
      // An external sale can consume more gold than was recorded locally.
      // Consume the documented holdings, but leave this sale's profit unknown.
      grams = 0
      costFen = 0
      salesWithoutCost++
      sales.set(trade.id, { gramsWithoutCost: -remaining })
      continue
    }
    const soldCost = remaining <= weightTolerance ? costFen : Math.round(costFen * trade.grams / grams)
    const profit = Math.round((goldSaleProceedsFen(trade) - soldCost) * 100) / 100
    grams = remaining <= weightTolerance ? 0 : remaining
    costFen -= soldCost
    realizedFen += profit
    sales.set(trade.id, { profitFen: profit })
  }

  return { grams, costFen, realizedFen: Math.round(realizedFen * 100) / 100, salesWithoutCost, sales }
}
