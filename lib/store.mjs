import { getStore } from '@netlify/blobs'

let storeOverride = null
export function setStoreForTests(s) { storeOverride = s }

export function store() {
  return storeOverride || getStore({ name: 'foody', consistency: 'strong' })
}

export const monthKey = (d = new Date()) => d.toISOString().slice(0, 7)

// ---- spots (written by sync only; cached per warm function instance) ----
let spotsCache = null // { etag, data }
export async function getSpots() {
  const s = store()
  const entry = await s.getWithMetadata('spots', { type: 'json', ...(spotsCache ? { etag: spotsCache.etag } : {}) })
  if (entry === null) return {}
  if (spotsCache && entry.etag === spotsCache.etag && entry.data === null) return spotsCache.data
  spotsCache = { etag: entry.etag, data: entry.data || {} }
  return spotsCache.data
}
export async function saveSpots(spots) {
  await store().setJSON('spots', spots)
  spotsCache = null
}

// ---- shared swipe state (left-swipes + roster), optimistic concurrency ----
const emptyState = () => ({ left: {}, roster: {} })

export async function getState() {
  const entry = await store().get('state', { type: 'json' })
  return entry || emptyState()
}

export async function updateState(mutate) {
  const s = store()
  for (let attempt = 0; attempt < 6; attempt++) {
    const entry = await s.getWithMetadata('state', { type: 'json' })
    const data = entry?.data || emptyState()
    const result = mutate(data)
    const opts = entry ? { onlyIfMatch: entry.etag } : { onlyIfNew: true }
    const { modified } = await s.setJSON('state', data, opts)
    if (modified) return result ?? data
    await new Promise(r => setTimeout(r, 50 + Math.random() * 150))
  }
  throw new Error('Could not save, please retry')
}

// ---- photo usage counter (approximate is fine: Google quota caps are the hard stop) ----
export async function bumpPhotoUsage() {
  const s = store()
  const key = `usage/photos/${monthKey()}`
  const n = (await s.get(key, { type: 'json' })) || 0
  await s.setJSON(key, n + 1)
  return n + 1
}
export async function getPhotoUsage() {
  return (await store().get(`usage/photos/${monthKey()}`, { type: 'json' })) || 0
}
