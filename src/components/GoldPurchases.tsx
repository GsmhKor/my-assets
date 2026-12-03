import { useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { goldSaleFee, goldSaleProceedsFen, summarizeGoldTrades } from '../domain/gold'
import type { GoldSide, GoldTrade } from '../domain/gold'
import { localDay } from '../domain/ledger'
import { readGoldTrades, saveGoldTrade } from '../services/database'
import { moneyChangeClass } from './balanceChange'
import './GoldPurchases.css'

const decimal = new Intl.NumberFormat('zh-CN', { minimumFractionDigits: 4, maximumFractionDigits: 4 })
const formatFen = (fen: number) => decimal.format(fen / 100)
const signedFen = (fen: number) => `${fen > 0 ? '+' : ''}${formatFen(fen)}`
const roundMoney = (value: number) => Math.round(value + Number.EPSILON * Math.abs(value))

export function GoldPurchases({ disabled }: { disabled: boolean }) {
  const [records, setRecords] = useState<GoldTrade[] | null>(null)
  const [side, setSide] = useState<GoldSide>('buy')
  const [mode, setMode] = useState<'grams' | 'amount'>('grams')
  const [price, setPrice] = useState('')
  const [quantity, setQuantity] = useState('')
  const [editing, setEditing] = useState<GoldTrade | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const form = useRef<HTMLFormElement>(null)

  useEffect(() => {
    let active = true
    void readGoldTrades().then(value => {
      if (active) setRecords(value)
    }).catch(() => {
      if (active) setError('无法读取买金记录，请重新打开此页。')
    })
    return () => { active = false }
  }, [])

  const totals = summarizeGoldTrades(records ?? [])
  const average = totals.grams > 0 ? totals.costFen / 100 / totals.grams : null
  const hasOnlyUnknownSales = totals.salesWithoutCost > 0 && totals.salesWithoutCost === totals.sales.size
  const action = side === 'buy' ? '买入' : '卖出'

  function edit(record: GoldTrade) {
    setEditing(record)
    setSide(record.side ?? 'buy')
    setMode('grams')
    setPrice(String(record.unitPrice))
    setQuantity(String(record.grams))
    setError('')
    form.current?.scrollIntoView({ block: 'start' })
  }

  function cancelEdit() {
    setEditing(null)
    setPrice('')
    setQuantity('')
    setError('')
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!records || disabled || saving) return
    const unitPrice = Number(price)
    const entered = Number(quantity)
    const amountFen = roundMoney((mode === 'grams' ? unitPrice * entered : entered) * 100)
    const grams = mode === 'grams' ? entered : amountFen / 100 / unitPrice
    if (!Number.isFinite(unitPrice) || unitPrice < 0.01 || !Number.isFinite(grams) || grams < 0.000001
      || amountFen < 1 || !Number.isSafeInteger(amountFen)) {
      setError('请输入有效的单价、克数或金额。')
      return
    }
    const trade: GoldTrade = { id: editing?.id ?? crypto.randomUUID(), day: editing?.day ?? localDay(), side, unitPrice, grams, amountFen }
    if (side === 'sell') {
      const suggested = editing?.receivedYuan ?? goldSaleProceedsFen(trade) / 100
      const input = window.prompt('请输入支付宝实际到账金额（元）。留空则按 0.4% 扣费计算。', suggested.toFixed(4))
      if (input === null) return
      const value = input.trim()
      if (value) {
        const amount = Number(value)
        if (!/^(?:\d+(?:\.\d{0,4})?|\.\d{1,4})$/.test(value) || !Number.isSafeInteger(roundMoney(amount * 10_000))) {
          setError('请输入有效的到账金额，最多 4 位小数。')
          return
        }
        trade.receivedYuan = amount
      }
    }
    setSaving(true)
    setError('')
    try {
      setRecords(await saveGoldTrade(trade, editing !== null))
      setEditing(null)
      setQuantity('')
    } catch (error) {
      setError(error instanceof Error ? error.message : '交易记录保存失败，请重试。')
    } finally {
      setSaving(false)
    }
  }

  return <div className="gold-purchases">
    <div className="section-heading"><h1>买金</h1><span className="local-badge gold-beta">Beta</span></div>
    <section className="card gold-panel" aria-labelledby="gold-average">
      <h2 id="gold-average">持仓平均买入价</h2>
      <p className="gold-average money">{average === null ? '—' : decimal.format(average)} <small>元/克</small></p>
      <p className="small muted">持仓 {decimal.format(totals.grams)} 克 · 成本 {formatFen(totals.costFen)} 元</p>
      <p className="small muted">已实现盈亏 <strong className={`money${moneyChangeClass(totals.realizedFen)}`}>{hasOnlyUnknownSales ? '—' : `${signedFen(totals.realizedFen)} 元`}</strong></p>
      {totals.salesWithoutCost > 0 && <p className="small muted">{totals.salesWithoutCost} 笔卖出缺少买入成本，未计入盈亏。</p>}
    </section>
    <form ref={form} className="card gold-panel gold-form" onSubmit={event => void save(event)}>
      <h2>{editing ? '修改交易' : '记录交易'}</h2>
      <div className="currency-switch compact" role="group" aria-label="交易方向">
        {(['buy', 'sell'] as const).map(option => <button key={option} type="button" className={side === option ? 'selected' : ''} aria-pressed={side === option} onClick={() => setSide(option)}>{option === 'buy' ? '买入' : '卖出'}</button>)}
      </div>
      <label className="field">成交单价（元/克）
        <input type="number" inputMode="decimal" min="0.01" step="any" required value={price} onChange={event => setPrice(event.target.value)} />
      </label>
      <div className="currency-switch compact" role="group" aria-label="录入方式">
        {(['grams', 'amount'] as const).map(option => <button key={option} type="button" className={mode === option ? 'selected' : ''} aria-pressed={mode === option} onClick={() => { if (mode !== option) { setMode(option); setQuantity('') } }}>{option === 'grams' ? '按克数' : '按金额'}</button>)}
      </div>
      <label className="field">{mode === 'grams' ? `${action}克数（克）` : `${action}金额（元${side === 'sell' ? '，扣费前' : ''}）`}
        <input type="number" inputMode="decimal" min={mode === 'grams' ? '0.000001' : '0.01'} step={mode === 'grams' ? 'any' : '0.01'} required value={quantity} onChange={event => setQuantity(event.target.value)} />
      </label>
      <p className="small muted">{side === 'sell' ? '卖出手续费固定为 0.4%。' : '买入免手续费。'}</p>
      {error && <p className="error-message" role="alert">{error}</p>}
      <button className="primary-button" type="submit" disabled={disabled || records === null || saving}>{saving ? '正在保存…' : editing ? '保存修改' : `保存${action}`}</button>
      {editing && <button className="text-button gold-cancel" type="button" onClick={cancelEdit} disabled={saving}>取消修改</button>}
    </form>
    <section className="card gold-panel" aria-labelledby="gold-records">
      <h2 id="gold-records">买卖记录</h2>
      {records === null ? <p className="small muted">{error ? '记录暂不可用。' : '正在读取…'}</p>
        : records.length === 0 ? <p className="small muted">暂无交易记录。</p>
        : <ul className="gold-records">{records.map(record => {
          const sold = record.side === 'sell'
          const paidFen = sold ? goldSaleProceedsFen(record) : record.amountFen
          const sale = totals.sales.get(record.id)
          return <li key={record.id}>
            <div><strong>{sold ? '卖出' : '买入'} {decimal.format(record.grams)} 克</strong><small className="muted">{record.day} · {decimal.format(record.unitPrice)} 元/克</small><button className="text-button" type="button" disabled={disabled || saving} onClick={() => edit(record)}>修改</button></div>
            <div>
              <strong className="money">{sold ? '到账' : '支出'} {formatFen(paidFen)} 元</strong>
              {sold && <small className="muted">手续费（按 0.4%）{formatFen(goldSaleFee(record.amountFen))} 元</small>}
              {sale && ('profitFen' in sale
                ? <small className={`money${moneyChangeClass(sale.profitFen)}`}>盈亏 {signedFen(sale.profitFen)} 元</small>
                : <small className="muted">{decimal.format(sale.gramsWithoutCost)} 克缺少买入成本</small>)}
            </div>
          </li>
        })}</ul>}
    </section>
  </div>
}
