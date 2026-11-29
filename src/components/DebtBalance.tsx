import type { Asset, Rate, Snapshot } from '../domain/ledger'
import { creditCardDebtSummary, money } from '../domain/ledger'
import { formatMoneyChange, moneyChangeClass } from './balanceChange'

export function DebtBalance({ assets, snapshots, rate, today }: { assets: Asset[]; snapshots: Snapshot[]; rate: Rate | null; today: string }) {
  const debt = creditCardDebtSummary(assets, snapshots, rate, today)
  const change = debt.change === null ? null : Math.sign(debt.change) * Math.round(Math.abs(debt.change) / 100) * 100
  const changeLabel = change === null ? '—' : formatMoneyChange(change, 'CNY', { showCurrency: false })
  return <p className="finance-line"><span className="finance-label">欠款</span><b className="money">{money(debt.total, 'CNY', 0)}</b><small className={`money debt-change${moneyChangeClass(change)}`} title="较昨日欠款变化金额">（{changeLabel}）</small></p>
}
