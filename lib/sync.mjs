import { textSearch, IDS_MASK, FULL_MASK, isFoodSpot, normalizePlace, SCHEMA } from './places.mjs'
import { store, getSpots, saveSpots, monthKey } from './store.mjs'

// Frankfurt incl. Sachsenhausen, Niederrad, Höchst, Bornheim, Fechenheim.
// Non-Frankfurt addresses (Offenbach, Eschborn, …) are dropped by isFoodSpot.
export const BOUNDS = { s: 50.055, w: 8.52, n: 50.175, e: 8.80 }
const STEP_LAT = 0.02
const STEP_LNG = 0.03
export const QUERIES = ['restaurant', 'cafe', 'bar', 'bakery', 'imbiss street food']
const MAX_DEPTH = 3
const REFRESH_AFTER = 45 * 24 * 3600 * 1000
const FULL_RESYNC_EVERY = 30 * 24 * 3600 * 1000

export function initialJobs() {
  const jobs = []
  for (let lat = BOUNDS.s; lat < BOUNDS.n - 1e-9; lat += STEP_LAT) {
    for (let lng = BOUNDS.w; lng < BOUNDS.e - 1e-9; lng += STEP_LNG) {
      const rect = [lat, lng, Math.min(lat + STEP_LAT, BOUNDS.n), Math.min(lng + STEP_LNG, BOUNDS.e)].map(v => +v.toFixed(5))
      for (const q of QUERIES) jobs.push({ rect, q, depth: 0 })
    }
  }
  return jobs
}

export function splitRect([s, w, n, e]) {
  const mLat = +((s + n) / 2).toFixed(5), mLng = +((w + e) / 2).toFixed(5)
  return [[s, w, mLat, mLng], [s, mLng, mLat, e], [mLat, w, n, mLng], [mLat, mLng, n, e]]
}

export async function getSyncState() {
  return (await store().get('sync', { type: 'json' })) || null
}

/**
 * Works through the job queue until `deadline` (ms timestamp) or the monthly
 * Enterprise budget is used. Safe to call repeatedly; progress is persisted.
 */
export async function runSync({ key, deadline, entBudget = 850, fetchImpl = fetch, log = console.log }) {
  const s = store()
  const now = Date.now()
  let st = await getSyncState()
  if (!st) st = { month: monthKey(), ent: 0, ids: 0, jobs: initialJobs(), startedAt: now, initialSyncDone: false, mask: FULL_MASK, schema: SCHEMA }
  if ((st.schema || 1) !== SCHEMA) {
    // new fields: walk the whole grid again; only spots with the old schema get re-fetched
    st.schema = SCHEMA; st.mask = FULL_MASK; st.jobs = initialJobs(); st.startedAt = now
  }
  if (st.month !== monthKey()) { st.month = monthKey(); st.ent = 0; st.ids = 0; st.budgetHit = false }
  if (!st.jobs.length && st.completedAt && now - st.completedAt > FULL_RESYNC_EVERY) {
    st.jobs = initialJobs(); st.startedAt = now
  }
  const hadJobs = st.jobs.length > 0
  const spots = { ...(await getSpots()) }
  let added = 0, refreshed = 0, jobsDone = 0, dirty = false

  const persist = async () => {
    if (dirty) await saveSpots(spots)
    await s.setJSON('sync', st)
    dirty = false
  }

  while (st.jobs.length && Date.now() < deadline) {
    const job = st.jobs[0]
    // 1) free probe: how many places does this tile hold for this query?
    const ids = []
    let token = null
    for (let page = 0; page < 3; page++) {
      const r = await textSearch({ key, query: job.q, rect: job.rect, mask: IDS_MASK, pageToken: token, fetchImpl })
      st.ids++
      ids.push(...r.places.map(p => p.id))
      token = r.nextPageToken
      if (!token) break
    }
    if (ids.length >= 60 && job.depth < MAX_DEPTH) {
      st.jobs.shift()
      st.jobs.unshift(...splitRect(job.rect).map(rect => ({ rect, q: job.q, depth: job.depth + 1 })))
      continue
    }
    const stale = ids.filter(id => !spots[id] || spots[id].v !== SCHEMA || Date.now() - spots[id].updatedAt > REFRESH_AFTER)
    if (!stale.length) { st.jobs.shift(); jobsDone++; continue }

    // 2) billable fetch with full details, 20 places per request
    const pagesNeeded = Math.ceil(ids.length / 20)
    if (st.ent + pagesNeeded > entBudget) { st.budgetHit = true; log(`budget reached (${st.ent})`); break }
    token = null
    for (let page = 0; page < 3; page++) {
      let r
      try {
        r = await textSearch({ key, query: job.q, rect: job.rect, mask: st.mask, pageToken: token, fetchImpl })
      } catch (err) {
        if (err.status === 400 && /reviewSummary/i.test(err.message) && st.mask.includes('reviewSummary')) {
          st.mask = st.mask.replace(',places.reviewSummary', '')
          page--; continue
        }
        throw err
      }
      st.ent++
      for (const p of r.places) {
        if (!isFoodSpot(p)) continue
        const prev = spots[p.id]
        spots[p.id] = normalizePlace(p, prev, { initialSyncDone: st.initialSyncDone })
        prev ? refreshed++ : added++
        dirty = true
      }
      token = r.nextPageToken
      if (!token) break
    }
    st.jobs.shift()
    jobsDone++
    if (jobsDone % 15 === 0) await persist()
  }

  if (hadJobs && !st.jobs.length) { st.initialSyncDone = true; st.completedAt = Date.now() }
  await persist()
  const summary = { added, refreshed, jobsDone, jobsLeft: st.jobs.length, ent: st.ent, ids: st.ids, total: Object.keys(spots).length, budgetHit: !!st.budgetHit }
  log('sync', JSON.stringify(summary))
  return summary
}

// Simple lock so the scheduler and manual kicks don't run two syncs at once.
export async function acquireLock(ttlMs = 14 * 60 * 1000) {
  const s = store()
  const cur = await s.get('lock/sync', { type: 'json' })
  if (cur && cur.until > Date.now()) return false
  await s.setJSON('lock/sync', { until: Date.now() + ttlMs })
  return true
}
export async function releaseLock() {
  await store().delete('lock/sync')
}
