export type GoldSide = 'buy' | 'sell'

export type GoldTrade = {
  id: string
  day: string
  side?: GoldSide
  unitPrice: number
  grams: number
  amountFen: number
}

const weightTolerance = 1e-9

export function goldSaleFee(amountFen: number) {
  return Math.round(amountFen / 250)
}

export function summarizeGoldTrades(records: readonly GoldTrade[]) {
  let grams = 0
  let costFen = 0
  let realizedFen = 0
  const saleProfits = new Map<string, number>()

  for (let index = records.length - 1; index >= 0; index--) {
    const trade = records[index]
    if (trade.side !== 'sell') {
      // Older buy records have no side and may contain a fee that was never charged.
      grams += trade.grams
      costFen += trade.amountFen
      continue
    }
    const remaining = grams - trade.grams
    if (remaining < -weightTolerance) throw new Error('有卖出记录超过当时的持仓，请检查买卖克数。')
    const soldCost = remaining <= weightTolerance ? costFen : Math.round(costFen * trade.grams / grams)
    const profit = trade.amountFen - goldSaleFee(trade.amountFen) - soldCost
    grams = remaining <= weightTolerance ? 0 : remaining
    costFen -= soldCost
    realizedFen += profit
    saleProfits.set(trade.id, profit)
  }

  return { grams, costFen, realizedFen, saleProfits }
}
