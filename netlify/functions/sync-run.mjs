// Background function: collects/refreshes Frankfurt spots for up to ~14 minutes.
import { runSync, acquireLock, releaseLock } from '../../lib/sync.mjs'

export default async (req) => {
  if (req.headers.get('x-sync-token') !== Netlify.env.get('SYNC_TOKEN')) return
  if (!(await acquireLock())) { console.log('sync already running'); return }
  try {
    await runSync({
      key: Netlify.env.get('GOOGLE_PLACES_KEY'),
      deadline: Date.now() + 13 * 60 * 1000,
      entBudget: Number(Netlify.env.get('PLACES_MONTHLY_BUDGET') || 850),
    })
  } catch (err) {
    console.error('sync failed', err)
  } finally {
    await releaseLock()
  }
}

export const config = { background: true, path: '/bg/sync' }
