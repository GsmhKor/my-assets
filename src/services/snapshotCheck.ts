import { dailySnapshotRate, ensureDailySnapshot, finalizeSnapshotRate, localDay } from '../domain/ledger.ts'
import type { Ledger, Rate } from '../domain/ledger.ts'

interface SnapshotCheckOptions {
  read: () => Ledger | null | Promise<Ledger>
  change: (transform: (ledger: Ledger) => Ledger, revision: number) => Promise<Ledger>
  rate: () => Rate | null
  canWrite: () => boolean
  fetchHistoricalRate: (day: string) => Promise<Rate | null>
  now?: () => Date
}

// Keep the lifecycle independent of React so suspended requests and concurrent checks
// use the same guards as ordinary edits. No local write waits for the network.
export function createSnapshotCheck(options: SnapshotCheckOptions) {
  const now = options.now ?? (() => new Date())
  const historyAttempts = new Map<string, number>()
  let running = false
  return async (retryHistory = false) => {
    if (running || !options.canWrite()) return false
    running = true
    try {
      let ledger = await options.read()
      if (!ledger || !options.canWrite()) return false
      if (dailySnapshotRate(ledger, options.rate(), now()) !== undefined) {
        ledger = await options.change(value => ensureDailySnapshot(value, options.rate(), now()), ledger.revision)
      }
      const clock = now()
      const today = localDay(clock)
      const latestPast = ledger.snapshots.findLast(snapshot => snapshot.day < today)
      // Retry unfinished new records even after another day has passed. For legacy
      // backups, check only the latest past record rather than repricing all history.
      let hasPending = false
      const previous = ledger.snapshots.findLast(snapshot => {
        const unfinished = snapshot.rateFinalized === false || (snapshot === latestPast && snapshot.rateFinalized === undefined)
        if (snapshot.day >= today || snapshot.rate?.source === '手动' || !unfinished) return false
        hasPending = true
        const attemptedAt = historyAttempts.get(snapshot.day)
        return retryHistory || attemptedAt === undefined || clock.getTime() - attemptedAt >= 15 * 60_000
      })
      if (!previous) return !hasPending
      historyAttempts.set(previous.day, clock.getTime())
      const historicalRate = await options.fetchHistoricalRate(previous.day)
      if (!options.canWrite()) return false
      await options.change(value => finalizeSnapshotRate(value, previous.day, historicalRate, now()), ledger.revision)
      return true
    } finally { running = false }
  }
}
