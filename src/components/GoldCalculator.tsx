import { useState } from 'react'
import './GoldCalculator.css'

const priceFormat = new Intl.NumberFormat('zh-CN', { minimumFractionDigits: 4, maximumFractionDigits: 4 })

export function GoldCalculator() {
  const [weight, setWeight] = useState('')
  const [value, setValue] = useState('')
  const [profit, setProfit] = useState('')

  const grams = Number(weight)
  const currentValue = Number(value)
  const profitOrLoss = Number(profit)
  const unitCost = (currentValue * 0.996 - profitOrLoss) / grams
  const canCalculate = weight !== '' && value !== '' && profit !== ''
    && grams > 0 && currentValue >= 0 && Number.isFinite(unitCost)

  return <section className="card gold-calculator" aria-labelledby="gold-calculator-title">
    <h1 id="gold-calculator-title">黄金成本计算器</h1>
    <label className="field">黄金克数（克）
      <input type="number" inputMode="decimal" min="0" step="any" value={weight} onChange={event => setWeight(event.target.value)} />
    </label>
    <label className="field">当前总价值（元）
      <input type="number" inputMode="decimal" min="0" step="any" value={value} onChange={event => setValue(event.target.value)} />
    </label>
    <label className="field">盈亏（元，盈利填正数，亏损填负数）
      <input type="number" step="any" value={profit} onChange={event => setProfit(event.target.value)} />
    </label>
    <div className="gold-result">
      <p className="small muted">扣除 0.4% 卖出手续费后的每克成本</p>
      <output className="money">{canCalculate ? `${priceFormat.format(unitCost)} 元/克` : '—'}</output>
    </div>
  </section>
}
