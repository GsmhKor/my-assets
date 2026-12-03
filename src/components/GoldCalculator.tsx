import './GoldCalculator.css'

const priceFormat = new Intl.NumberFormat('zh-CN', { minimumFractionDigits: 4, maximumFractionDigits: 4 })

type GoldDraft = { weight: string; price: string; profit: string }

export function GoldCalculator({ draft, onChange }: { draft: GoldDraft; onChange: (field: keyof GoldDraft, value: string) => void }) {
  const { weight, price, profit } = draft

  const grams = Number(weight)
  const pricePerGram = Number(price)
  const profitOrLoss = Number(profit)
  const unitCost = pricePerGram * 0.996 - profitOrLoss / grams
  const canCalculate = weight !== '' && price !== '' && profit !== ''
    && grams > 0 && pricePerGram >= 0 && Number.isFinite(unitCost)

  return <section className="card gold-calculator" aria-labelledby="gold-calculator-title">
    <h1 id="gold-calculator-title">黄金成本计算器</h1>
    <label className="field">黄金克数（克）
      <input type="number" inputMode="decimal" min="0" step="any" value={weight} onChange={event => onChange('weight', event.target.value)} />
    </label>
    <label className="field">当前金价（元/克）
      <input type="number" inputMode="decimal" min="0" step="any" value={price} onChange={event => onChange('price', event.target.value)} />
    </label>
    <label className="field">盈亏（元，盈利填正数，亏损填负数）
      <input type="number" step="any" value={profit} onChange={event => onChange('profit', event.target.value)} />
    </label>
    <div className="gold-result">
      <p className="small muted">扣除 0.4% 卖出手续费后的每克成本</p>
      <output className="money">{canCalculate ? `${priceFormat.format(unitCost)} 元/克` : '—'}</output>
    </div>
  </section>
}
