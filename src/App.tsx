import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useRegisterSW } from 'virtual:pwa-register/react'
import { AssetEditor } from './components/AssetEditor'
import { History } from './components/History'
import { TotalBalance } from './components/TotalBalance'
import { DebtBalance } from './components/DebtBalance'
import { RateHistory } from './components/RateHistory'
import { Icon } from './components/Icon'
import { ThemeToggle } from './components/ThemeToggle'
import { themeDetails, themePreference } from './domain/theme'
import { balanceChange, formatMoneyChange, formatPercent, moneyChangeClass } from './components/balanceChange'
import { convertedTotal, correctSnapshotAmount, currencyName, dailySnapshotRate, EMPTY_LEDGER, ensureDailySnapshot, investmentSummary, lentOutTotal, localDay, money, newerRate, removeAsset, reportedAssetTotals, resetHistory, saveAsset, sumAssets, validRate } from './domain/ledger'
import type { Asset, Currency, Draft, Ledger, Rate } from './domain/ledger'
import { assetSortLabels, assetSortPreference, nextAssetSort, sortAssets } from './domain/assetSort'
import type { AssetSortOrder } from './domain/assetSort'
import { resolveAssetActivity } from './domain/assetActivity'
import { changeLedger, readLedger } from './services/database'
import { cachedRate, cacheRate, fetchHistoricalRate, refreshCurrentRate } from './services/rates'
import { createSnapshotCheck } from './services/snapshotCheck'
import { downloadBackup, readBackup } from './services/backup'
import { activateAppUpdate, checkForAppUpdate } from './services/appUpdate'
import homeCat from './assets/cat-tab-home.png'
import assetsCat from './assets/cat-tab-bills.png'
import historyCat from './assets/cat-tab-stats.png'
import settingsCat from './assets/cat-tab-settings.png'
import emptyAssetsCat from './assets/cat-empty-bills.webp'
import settingsPrivacyCat from './assets/cat-settings-privacy.webp'
import './App.css'

type Tab = 'home' | 'assets' | 'history' | 'settings'
const tabs: { id: Tab; label: string; image: string }[] = [
  { id: 'home', label: '首页', image: homeCat },
  { id: 'assets', label: '资产', image: assetsCat },
  { id: 'history', label: '历史', image: historyCat },
  { id: 'settings', label: '设置', image: settingsCat },
]
function preference(key: string, fallback: string) { try { return localStorage.getItem(`my-assets-${key}`) ?? fallback } catch { return fallback } }
function remember(key: string, value: string) { try { localStorage.setItem(`my-assets-${key}`, value) } catch { /* storage may be unavailable */ } }
function errorText(error: unknown) { return error instanceof Error ? error.message : '操作失败，请重试。' }
const assetBalanceFormat = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 0 })

export default function App() {
  const [tab, setTab] = useState<Tab>('home')
  const [ledger, setLedger] = useState<Ledger | null>(null)
  const ledgerLoaded = ledger !== null
  const ledgerRef = useRef<Ledger | null>(null)
  const [loadError, setLoadError] = useState('')
  const [currency, setCurrency] = useState<Currency>(() => preference('currency', 'JPY') === 'CNY' ? 'CNY' : 'JPY')
  const [theme, setTheme] = useState(() => themePreference(preference('theme', 'custom')))
  const [today, setToday] = useState(localDay)
  const [liveRate, setLiveRate] = useState<Rate | null>(cachedRate)
  const latest = ledger?.snapshots.at(-1)
  const savedRate = latest?.day === today ? latest.rate : null
  const rate = useMemo(() => newerRate(savedRate, liveRate, today), [savedRate, liveRate, today])
  const rateRef = useRef(rate)
  rateRef.current = rate
  const [rateBusy, setRateBusy] = useState(false)
  const ratePending = useRef(false)
  const [rateError, setRateError] = useState('')
  const [editor, setEditor] = useState<{ asset?: Asset; revision: number; history?: { day: string; affectsCurrent: boolean } } | null>(null)
  const editorRef = useRef(editor)
  editorRef.current = editor
  const [snapshotError, setSnapshotError] = useState('')
  const [saving, setBusy] = useState(false)
  const [updating, setUpdating] = useState(false)
  const [checkingUpdate, setCheckingUpdate] = useState(false)
  const [pullState, setPullState] = useState<'idle' | 'pulling' | 'ready'>('idle')
  const [pullChecking, setPullChecking] = useState(false)
  const checkUpdatePending = useRef(false)
  const updatePending = useRef(false)
  const [updateError, setUpdateError] = useState('')
  const [activatedUpdate, setActivatedUpdate] = useState(false)
  const [swRegistration, setSWRegistration] = useState<ServiceWorkerRegistration>()
  const busy = saving || updating
  const mutationPending = useRef(false)
  const [message, setMessage] = useState('')
  const [assetSort, setAssetSort] = useState<AssetSortOrder>(() => assetSortPreference(preference('asset-sort-mode', 'default')))
  const importInput = useRef<HTMLInputElement>(null)
  const channel = useRef<BroadcastChannel | null>(null)
  const { needRefresh: [needRefresh, setNeedRefresh] } = useRegisterSW({
    onRegisteredSW(_url, registration) { setSWRegistration(registration) },
    // Keep reload under the button's control, including updates from other windows.
    onNeedReload() { setActivatedUpdate(true) },
  })
  useEffect(() => {
    if (!swRegistration) return
    let lastCheck = 0
    const check = () => {
      if (document.hidden) return
      if (swRegistration.waiting) { setNeedRefresh(true); return }
      if (swRegistration.installing || checkUpdatePending.current || Date.now() - lastCheck < 60_000) return
      lastCheck = Date.now()
      void swRegistration.update().catch(() => { lastCheck = 0 })
    }
    check()
    document.addEventListener('visibilitychange', check)
    window.addEventListener('pageshow', check)
    window.addEventListener('online', check)
    return () => {
      document.removeEventListener('visibilitychange', check)
      window.removeEventListener('pageshow', check)
      window.removeEventListener('online', check)
    }
  }, [swRegistration, setNeedRefresh])
  async function checkAppUpdate() {
    if (checkUpdatePending.current || updatePending.current) return
    checkUpdatePending.current = true; setCheckingUpdate(true); setMessage('')
    try {
      const available = needRefresh || activatedUpdate || await checkForAppUpdate(swRegistration)
      if (available) { setNeedRefresh(true); setUpdateError(''); setMessage('新版本已就绪，请点击「更新应用」。') }
      else setMessage('当前已是最新版本。')
    } catch (error) { setMessage(errorText(error)) }
    finally { checkUpdatePending.current = false; setCheckingUpdate(false) }
  }
  useEffect(() => {
    const surface = document.querySelector<HTMLDivElement>('.app-shell')
    if (!surface) return
    let start: { x: number; y: number } | null = null
    let ready = false
    const reset = () => { start = null; ready = false; setPullState('idle') }
    const onStart = (event: TouchEvent) => {
      if (event.touches.length !== 1 || window.scrollY > 0 || editor || checkingUpdate || updating || saving) return
      const target = event.target
      if (target instanceof Element && target.closest('button,input,select,textarea,dialog,[role="slider"],[contenteditable="true"]')) return
      start = { x: event.touches[0].clientX, y: event.touches[0].clientY }
    }
    const onMove = (event: TouchEvent) => {
      if (!start) return
      if (event.touches.length !== 1) { reset(); return }
      const deltaX = event.touches[0].clientX - start.x
      const deltaY = event.touches[0].clientY - start.y
      if (deltaY <= 0 || Math.abs(deltaX) > deltaY || window.scrollY > 0) { reset(); return }
      if (event.cancelable) event.preventDefault()
      ready = Math.round(deltaY * .55) >= 64
      setPullState(ready ? 'ready' : 'pulling')
    }
    const onEnd = () => {
      const shouldCheck = ready
      reset()
      if (shouldCheck) {
        setPullChecking(true)
        void checkAppUpdate().finally(() => setPullChecking(false))
      }
    }
    surface.addEventListener('touchstart', onStart, { passive: true })
    surface.addEventListener('touchmove', onMove, { passive: false })
    surface.addEventListener('touchend', onEnd)
    surface.addEventListener('touchcancel', reset)
    return () => {
      surface.removeEventListener('touchstart', onStart)
      surface.removeEventListener('touchmove', onMove)
      surface.removeEventListener('touchend', onEnd)
      surface.removeEventListener('touchcancel', reset)
      if (start) reset()
    }
  }, [editor, checkingUpdate, updating, saving, needRefresh, activatedUpdate, swRegistration])
  async function updateApp() {
    if (mutationPending.current || updatePending.current || editor) return
    updatePending.current = true; setUpdating(true); setUpdateError('')
    try {
      await activateAppUpdate(swRegistration)
      window.location.reload()
    } catch (error) {
      setUpdateError(errorText(error))
      updatePending.current = false; setUpdating(false)
    }
  }
  const reload = useCallback(async () => {
    try {
      const value = await readLedger()
      // A foreground read can finish after a background snapshot transaction.
      if (!ledgerRef.current || value.revision > ledgerRef.current.revision) { ledgerRef.current = value; setLedger(value) }
      setLoadError('')
    }
    catch { setLoadError('无法读取本地资产。请重试；已有数据不会被清空。') }
  }, [])
  const mutate = useCallback(async (transform: (value: Ledger) => Ledger, revision = ledgerRef.current?.revision) => {
    if (revision === undefined || mutationPending.current || updatePending.current) throw new Error('正在处理其他操作，请稍后再试。')
    mutationPending.current = true; setBusy(true)
    try {
      const value = await changeLedger(revision, transform)
      if (value.revision === revision) return value
      ledgerRef.current = value
      setLedger(value)
      setToday(localDay())
      channel.current?.postMessage({ revision: value.revision })
      return value
    } catch (error) { await reload(); throw error }
    finally { mutationPending.current = false; setBusy(false) }
  }, [reload])
  const checkSnapshots = useMemo(() => createSnapshotCheck({
    read: () => ledgerRef.current,
    change: mutate,
    rate: () => rateRef.current,
    canWrite: () => !!ledgerRef.current && !document.hidden && !editorRef.current && !mutationPending.current && !updatePending.current,
    fetchHistoricalRate,
  }), [mutate])
  const checkDaily = useCallback(async (retryHistory = false) => {
    setToday(localDay())
    try { if (await checkSnapshots(retryHistory)) setSnapshotError('') }
    catch (error) { setSnapshotError(`快照检查未完成：${errorText(error)} 将自动重试。`) }
  }, [checkSnapshots])
  useEffect(() => {
    if (!ledger || editor || busy) return
    // Give the first screen a paint before any automatic write copies the ledger.
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => void checkDaily())
    })
    return () => cancelAnimationFrame(frame)
  }, [ledger, rate, editor, busy, checkDaily])
  useLayoutEffect(() => { void reload() }, [reload])
  useEffect(() => {
    if (typeof BroadcastChannel === 'undefined') return
    const instance = new BroadcastChannel('my-assets-changes'); channel.current = instance
    instance.onmessage = event => {
      const revision = event.data?.revision
      if (ledgerRef.current && Number.isSafeInteger(revision) && revision <= ledgerRef.current.revision) return
      void reload()
    }
    return () => { instance.close(); channel.current = null }
  }, [reload])
  const refreshRate = useCallback(async (syncToday = false) => {
    if (ratePending.current) return
    ratePending.current = true; setRateBusy(true)
    try {
      const result = await refreshCurrentRate({
        apply: next => {
          const day = localDay()
          const selected = newerRate(rateRef.current, next, day)
          if (selected) cacheRate(selected)
          rateRef.current = selected
          setLiveRate(selected)
          setRateError('')
          setToday(day)
        },
        syncSnapshot: syncToday && ledgerRef.current?.snapshots.length ? async next => {
          // The automatic check retries after editing or another write finishes.
          if (editorRef.current || mutationPending.current || updatePending.current) return
          const current = ledgerRef.current
          if (!current || dailySnapshotRate(current, next, new Date()) === undefined) return
          await mutate(value => ensureDailySnapshot(value, next), current.revision)
        } : undefined,
      })
      if ('snapshotError' in result) setRateError(`汇率已更新，今日快照暂未同步：${errorText(result.snapshotError)} 将自动重试。`)
    } catch (error) { setRateError(`汇率更新失败：${errorText(error)} 有缓存时继续使用上次汇率，请稍后刷新。`) }
    finally { ratePending.current = false; setRateBusy(false) }
  }, [mutate])
  useEffect(() => {
    if (!ledgerLoaded) return
    void refreshRate()
    let reloading = false
    const foreground = async () => {
      if (document.hidden || reloading) return
      reloading = true
      try { await reload() }
      finally { reloading = false }
      if (!document.hidden) { void checkDaily(true); void refreshRate() }
    }
    const onPageShow = (event: PageTransitionEvent) => { if (event.persisted) void foreground() }
    const online = () => { if (!document.hidden) { void checkDaily(true); void refreshRate() } }
    const clock = window.setInterval(() => { void checkDaily() }, 30000)
    const interval = window.setInterval(() => { if (!document.hidden) void refreshRate() }, 15 * 60000)
    document.addEventListener('visibilitychange', foreground); window.addEventListener('online', online); window.addEventListener('pageshow', onPageShow)
    return () => { clearInterval(clock); clearInterval(interval); document.removeEventListener('visibilitychange', foreground); window.removeEventListener('online', online); window.removeEventListener('pageshow', onPageShow) }
  }, [ledgerLoaded, refreshRate, reload, checkDaily])
  useEffect(() => { remember('currency', currency) }, [currency])
  useLayoutEffect(() => {
    document.documentElement.dataset.theme = theme
    document.documentElement.style.colorScheme = themeDetails[theme].colorScheme
    document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]').forEach(meta => { meta.content = themeDetails[theme].browserColor })
    remember('theme', theme)
  }, [theme])
  useEffect(() => { if (!message) return; const timer = setTimeout(() => setMessage(''), 6500); return () => clearTimeout(timer) }, [message])
  function edit(asset?: Asset) { if (ledger && !busy) setEditor({ asset, revision: ledger.revision }) }
  const correctHistorical = useCallback((day: string, asset: Asset) => {
    if (!ledger || busy) return
    setEditor({ asset, revision: ledger.revision, history: { day, affectsCurrent: ledger.snapshots.at(-1)?.day === day } })
  }, [ledger, busy])
  async function save(draft: Draft, entry: { at: Date; rate: Rate | null }) {
    if (editor?.history && editor.asset) {
      const { day } = editor.history
      const assetId = editor.asset.id
      await mutate(value => correctSnapshotAmount(value, day, assetId, draft.amount), editor.revision)
      setMessage(`已修正 ${day} 的历史金额与总资产。`)
    } else {
      const day = localDay(entry.at)
      await mutate(value => {
        const now = new Date()
        if (day > localDay(now)) throw new Error('录入日期晚于设备日期，请先校正设备日期。')
        const entryRate = newerRate(entry.rate, rate, day)
        const saved = saveAsset(value, draft, entryRate, entry.at)
        // Carry the balance forward in the same transaction, without counting a second edit.
        return ensureDailySnapshot(saved, rate, now)
      }, editor?.revision)
      setMessage(`已保存 ${day} 的余额与总资产快照。`)
    }
  }
  async function remove(id: string) { await mutate(value => removeAsset(value, id, rate), editor?.revision); setMessage('已从当前资产移除，之前的快照仍保留。') }
  async function resetHistorical() {
    if (!ledger || busy || !ledger.snapshots.length) return
    if (!window.confirm('重置后将删除此前所有历史快照，以今天的当前资产余额作为图表新起点。当前资产不会删除。确定重置吗？')) return
    try {
      const currentRate = rate && validRate(rate) && rate.date <= localDay() ? rate : null
      await mutate(value => resetHistory(value, currentRate), ledger.revision)
      setMessage('历史已重置，图表从今天重新开始。')
    } catch (error) { setMessage(errorText(error)) }
  }
  async function restore(file: File) {
    const revision = ledgerRef.current?.revision
    try {
      const restored = await readBackup(file)
      if (!window.confirm(`备份包含 ${restored.assets.length} 项资产、${restored.snapshots.length} 天快照。恢复将覆盖本应用当前的全部资产与历史，是否继续？`)) return
      await mutate(() => restored, revision); setMessage('备份已恢复。')
    } catch (error) { setMessage(errorText(error)) }
  }
  function exportLedger() {
    if (!ledger || busy) return
    try { downloadBackup(ledger) }
    catch (error) { setMessage(errorText(error)) }
  }
  const assets = ledger?.assets ?? EMPTY_LEDGER.assets
  const totals = useMemo(() => reportedAssetTotals(sumAssets(assets), assets), [assets])
  const total = convertedTotal(totals, currency, rate)
  const investment = useMemo(() => investmentSummary(assets, rate), [assets, rate])
  const lentOut = useMemo(() => lentOutTotal(assets, rate), [assets, rate])
  const investmentPercent = formatPercent(investment.returnPercent)
  const visibleAssets = useMemo(() => tab === 'assets' && ledger
    ? sortAssets(ledger.assets, assetSort, assetSort === 'default' ? resolveAssetActivity(ledger, today) : {}, today)
    : [], [tab, ledger, assetSort, today])
  function assetRows(rows: Asset[]) {
    return rows.map(asset => {
      const previous = ledger?.snapshots.findLast(snapshot => snapshot.day < asset.updatedDay)
      const change = balanceChange(asset, previous)
      const balance = assetBalanceFormat.format(asset.amountMinor / (asset.currency === 'JPY' ? 1 : 100))
      return <button className="asset-row" key={asset.id} disabled={busy} onClick={() => edit(asset)} aria-label={`编辑 ${asset.source}，${asset.currency} ${balance}，变化${change === null ? '暂无记录' : formatMoneyChange(change, asset.currency)}`}>
        <span className="asset-copy" title={asset.source}>{asset.source}</span>
        <span className="asset-money money"><span className="asset-currency">{asset.currency}</span><span className="asset-amount">{balance}</span></span>
        <span className={`asset-delta money${moneyChangeClass(change)}`} title={previous ? `较 ${previous.day} ${change === null ? '暂无可比记录' : formatMoneyChange(change, asset.currency)}` : '暂无可比记录'}>{change === null ? '0' : formatMoneyChange(change, asset.currency, { showCurrency: false })}</span>
      </button>
    })
  }
  return <div className="app-shell">
    {(pullState !== 'idle' || pullChecking) && <div className={`pull-update${pullState === 'ready' ? ' pull-update-ready' : ''}`} role="status" aria-live="polite">{pullChecking ? '正在检查更新…' : pullState === 'ready' ? '松开检查更新' : '下拉检查更新'}</div>}
    <main className="page">
      <header className="app-header">
        <div className="brand"><img src={`${import.meta.env.BASE_URL}pwa-192x192-v1.8.0.png`} alt="" /><div className="brand-title"><strong>资金账本</strong><small className="brand-version">{__APP_VERSION__}</small></div></div>
        <div className="header-actions">
          {tab !== 'settings' && <button type="button" className="local-badge currency-toggle" aria-label={`当前币种：${currencyName(currency)}，点击切换为${currencyName(currency === 'JPY' ? 'CNY' : 'JPY')}`} title="切换登记与统计币种" onClick={() => setCurrency(value => value === 'JPY' ? 'CNY' : 'JPY')}>{currencyName(currency)}</button>}
        </div>
      </header>
      {snapshotError && <p className="notice small" role="status">{snapshotError}</p>}
      {(needRefresh || activatedUpdate) && !editor && <div className="notice app-update" aria-busy={updating}><span role="status">{updateError || (updating ? '正在应用新版本…' : saving ? '正在保存，请稍候…' : '新版本已就绪')}</span><button type="button" className="text-button" disabled={busy} onClick={() => void updateApp()}>{updating ? '正在更新…' : updateError ? '重试更新' : '更新应用'}</button></div>}
      {loadError ? <div className="card error-message" role="alert">{loadError}<button className="primary-button" onClick={() => void reload()}>重新读取</button></div> : !ledger ? <p className="empty-copy" role="status">正在打开资金账本…</p> : <>
        {tab === 'home' && <>
          <section className="balance-card" aria-label="当前总资产"><p className="eyebrow">我的总资产 · {currencyName(currency)}</p><TotalBalance total={total} snapshots={ledger.snapshots} currency={currency} rate={rate} today={today}>
            <div className={`finance-lines${currency === 'JPY' ? ' finance-lines-hidden' : ''}`} aria-hidden={currency === 'JPY'}>
              <p className="finance-line"><span className="finance-label">投资</span><b className={`money${investment.cash !== null && investment.cash < 0 ? ' negative' : ''}`}>{money(investment.cash, 'CNY', 0)}</b><small className={`money investment-return${investment.returnPercent === null ? '' : investment.returnPercent > 0 ? ' profit' : investment.returnPercent < 0 ? ' loss' : ''}`}>（{investmentPercent}）</small></p>
              <DebtBalance assets={ledger.assets} snapshots={ledger.snapshots} rate={rate} today={today} />
              <p className="finance-line"><span className="finance-label">出借</span><b className={`money${lentOut !== null && lentOut < 0 ? ' negative' : ''}`}>{money(lentOut, 'CNY', 0)}</b></p>
            </div>
          </TotalBalance><div className="native-totals"><div><span>日元资产</span><b className={`money${totals.JPY < 0 ? ' negative' : ''}`}>{money(totals.JPY, 'JPY')}</b></div><div><span>人民币资产</span><b className={`money${totals.CNY < 0 ? ' negative' : ''}`}>{money(totals.CNY, 'CNY', 0)}</b></div></div></section>
          <RateHistory snapshots={ledger.snapshots} today={today} rate={rate} totals={totals} currency={currency} refreshing={rateBusy} disabled={busy} onRefresh={() => void refreshRate(true)} />
          {rateError && <p className="notice small" role="status">{rateError}</p>}
          {total === null && <p className="notice small">缺少汇率，暂不能合并两种币种；请联网后刷新。</p>}
        </>}
        {tab === 'assets' && <>
          <div className="section-heading assets-heading"><h2>资产明细 <small>{ledger.assets.length} 项</small></h2><button type="button" className="asset-sort-toggle" aria-label={`当前${assetSort === 'default' ? '默认排序' : `按名称拼音${assetSortLabels[assetSort]}`}，点击切换为${assetSortLabels[nextAssetSort(assetSort)]}`} title="切换排序" onClick={() => { const next = nextAssetSort(assetSort); setAssetSort(next); remember('asset-sort-mode', next) }}>{assetSortLabels[assetSort]}</button></div>
          <section className={`card assets-list${visibleAssets.length ? ' assets-list-filled' : ''}`}>{visibleAssets.length ? assetRows(visibleAssets) : <div className="empty"><img src={emptyAssetsCat} alt="" /><h2>从第一份资产开始</h2><p>点击右下角猫咪，填写来源和当前余额。</p><button className="text-button" onClick={() => edit()}>记录资产</button></div>}</section>
        </>}
        {tab === 'history' && <History ledger={ledger} currency={currency} today={today} currentRate={rate} onCorrect={correctHistorical} onReset={() => void resetHistorical()} busy={busy} />}
        {tab === 'settings' && <>
          <div className="section-heading"><h1>设置</h1></div>
          <div className="settings-grid">
            <button type="button" className="card settings-action" disabled={busy} onClick={() => importInput.current?.click()}><Icon name="upload" size={24} /><span>导入</span></button>
            <button type="button" className="card settings-action" onClick={exportLedger} disabled={busy}><Icon name="download" size={24} /><span>导出</span></button>
            <ThemeToggle theme={theme} onChange={setTheme} />
            <button type="button" className="card settings-action settings-update" disabled={checkingUpdate || updating} aria-label={checkingUpdate ? '正在检查更新' : '查看更新'} aria-busy={checkingUpdate} onClick={() => void checkAppUpdate()}><img src={settingsPrivacyCat} alt="" /><span>{checkingUpdate ? '检查中' : '更新'}</span></button>
          </div>
          <input ref={importInput} type="file" hidden accept=".json,application/json" onChange={event => { const file = event.target.files?.[0]; event.target.value = ''; if (file) void restore(file) }} />
        </>}
      </>}
    </main>
    {ledger && !loadError && tab !== 'settings' && <button className="floating-add" onClick={() => edit()} disabled={busy} aria-label="记录资产" title="记录资产" />}
    <nav className="tab-bar" aria-label="主导航">{tabs.map(item => <button key={item.id} className={tab === item.id ? 'active' : ''} aria-current={tab === item.id ? 'page' : undefined} onClick={() => setTab(item.id)}><img src={item.image} alt="" /><span>{item.label}</span></button>)}</nav>
    {editor && <AssetEditor asset={editor.asset} history={editor.history} currency={currency} rate={rate} previous={editor.asset && !editor.history ? ledger?.snapshots.findLast(snapshot => snapshot.day < editor.asset!.updatedDay) : undefined} onClose={() => setEditor(null)} onSave={save} onDelete={remove} />}
    {message && <div className="toast" role="status">{message}</div>}
  </div>
}
