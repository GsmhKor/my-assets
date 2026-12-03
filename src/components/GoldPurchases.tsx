import { useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import { localDay } from '../domain/ledger'
import { addGoldPurchase, readGoldPurchases } from '../services/database'
import type { GoldPurchase } from '../services/database'
import './GoldPurchases.css'

const yuan = new Intl.NumberFormat('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const weight = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 6 })
const formatFen = (fen: number) => yuan.format(fen / 100)
const roundMoney = (value: number) => Math.round(value + Number.EPSILON * Math.abs(value))

export function GoldPurchases({ disabled }: { disabled: boolean }) {
  const [records, setRecords] = useState<GoldPurchase[] | null>(null)
  const [mode, setMode] = useState<'grams' | 'amount'>('grams')
  const [price, setPrice] = useState('')
  const [quantity, setQuantity] = useState('')
  const [feeRate, setFeeRate] = useState('0.4')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    let active = true
    void readGoldPurchases().then(value => {
      if (active) setRecords(value)
    }).catch(() => {
      if (active) setError('无法读取买金记录，请重新打开此页。')
    })
    return () => { active = false }
  }, [])

  const totals = (records ?? []).reduce((total, record) => ({
    grams: total.grams + record.grams,
    costFen: total.costFen + record.amountFen + record.feeFen,
  }), { grams: 0, costFen: 0 })
  const average = totals.grams > 0 ? totals.costFen / 100 / totals.grams : null

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!records || disabled || saving) return
    const unitPrice = Number(price)
    const entered = Number(quantity)
    const percent = Number(feeRate)
    const amountFen = roundMoney((mode === 'grams' ? unitPrice * entered : entered) * 100)
    const grams = mode === 'grams' ? entered : amountFen / 100 / unitPrice
    const feeFen = roundMoney(amountFen * percent / 100)
    if (!Number.isFinite(unitPrice) || unitPrice < 0.01 || !Number.isFinite(grams) || grams < 0.000001
      || !feeRate.trim() || percent < 0 || percent > 100 || amountFen < 1 || !Number.isSafeInteger(amountFen + feeFen)) {
      setError('请输入有效的单价、克数或金额，以及 0～100% 的手续费率。')
      return
    }
    setSaving(true)
    setError('')
    try {
      setRecords(await addGoldPurchase({ id: crypto.randomUUID(), day: localDay(), unitPrice, grams, amountFen, feeFen }))
      setQuantity('')
    } catch {
      setError('买金记录保存失败，请重试。')
    } finally {
      setSaving(false)
    }
  }

  return <div className="gold-purchases">
    <div className="section-heading"><h1>买金</h1><span className="local-badge gold-beta">Beta</span></div>
    <section className="card gold-panel" aria-labelledby="gold-average">
      <h2 id="gold-average">含手续费平均买入价</h2>
      <p className="gold-average money">{average === null ? '—' : yuan.format(average)} <small>元/克</small></p>
      <p className="small muted">累计 {weight.format(totals.grams)} 克 · 总成本 {formatFen(totals.costFen)} 元</p>
    </section>
    <form className="card gold-panel gold-form" onSubmit={event => void save(event)}>
      <h2>记录买入</h2>
      <label className="field">成交单价（元/克）
        <input type="number" inputMode="decimal" min="0.01" step="any" required value={price} onChange={event => setPrice(event.target.value)} />
      </label>
      <div className="currency-switch compact" role="group" aria-label="买入录入方式">
        {(['grams', 'amount'] as const).map(option => <button key={option} type="button" className={mode === option ? 'selected' : ''} aria-pressed={mode === option} onClick={() => { if (mode !== option) { setMode(option); setQuantity('') } }}>{option === 'grams' ? '按克数' : '按金额'}</button>)}
      </div>
      <label className="field">{mode === 'grams' ? '买入克数（克）' : '买入金额（元，不含手续费）'}
        <input type="number" inputMode="decimal" min={mode === 'grams' ? '0.000001' : '0.01'} step={mode === 'grams' ? 'any' : '0.01'} required value={quantity} onChange={event => setQuantity(event.target.value)} />
      </label>
      <label className="field">手续费率（%）
        <input type="number" inputMode="decimal" min="0" max="100" step="any" required value={feeRate} onChange={event => setFeeRate(event.target.value)} />
      </label>
      {error && <p className="error-message" role="alert">{error}</p>}
      <button className="primary-button" type="submit" disabled={disabled || records === null || saving}>{saving ? '正在保存…' : '保存买入'}</button>
    </form>
    <section className="card gold-panel" aria-labelledby="gold-records">
      <h2 id="gold-records">买入记录</h2>
      {records === null ? <p className="small muted">{error ? '记录暂不可用。' : '正在读取…'}</p>
        : records.length === 0 ? <p className="small muted">暂无买入记录。</p>
        : <ul className="gold-records">{records.map(record => <li key={record.id}>
          <div><strong>{weight.format(record.grams)} 克</strong><small className="muted">{record.day} · {yuan.format(record.unitPrice)} 元/克</small></div>
          <div><strong className="money">{formatFen(record.amountFen + record.feeFen)} 元</strong><small className="muted">手续费 {formatFen(record.feeFen)} 元</small></div>
        </li>)}</ul>}
    </section>
  </div>
}
