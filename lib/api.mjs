import { getSpots, getState, updateState, store, getPhotoUsage, bumpPhotoUsage } from './store.mjs'
import { priority, SCHEMA } from './places.mjs'
import { vibeSummary, cleanWords, estimatePerPerson } from './vibe.mjs'
import { getSyncState } from './sync.mjs'

const env = name => (globalThis.Netlify?.env?.get(name) ?? process.env[name])
export const PHOTO_BUDGET = () => Number(env('PHOTO_BUDGET') || 950)
const json = (data, status = 200, headers = {}) =>
  new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store', ...headers } })

export function authorized(req) {
  const pass = env('APP_PASSPHRASE')
  if (!pass) return true
  const url = new URL(req.url)
  const given = req.headers.get('x-pass') || url.searchParams.get('k') || ''
  return given.trim().toLowerCase() === pass.trim().toLowerCase()
}

// Shape a stored spot for the client (also upgrades spots collected with the older schema).
export function present(s, extra = {}) {
  const { snippets, ...rest } = s
  const vibe = s.vibe || { ...vibeSummary((snippets || []).map(x => x.text)), reviewAvg: null, n: (snippets || []).length }
  return { ...rest, ...extra, words: cleanWords(s.words), vibe, pp: estimatePerPerson(s) }
}

export function buildDeck(spots, state, exclude = new Set()) {
  const unseen = [], seen = []
  for (const s of Object.values(spots)) {
    if (state.roster[s.id] || exclude.has(s.id)) continue
    if (state.left[s.id]) seen.push(s)
    else unseen.push(s)
  }
  unseen.sort((a, b) => priority(b) - priority(a))
  seen.sort((a, b) => state.left[a.id] - state.left[b.id])
  return { deck: unseen.concat(seen), unseen: unseen.length }
}

const PHOTO_RE = /^places\/[\w-]+\/photos\/[\w-]+$/

async function sha1(s) {
  const buf = await crypto.subtle.digest('SHA-1', new TextEncoder().encode(s))
  return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('')
}

export async function handlePhoto(req, { fetchImpl = fetch } = {}) {
  const url = new URL(req.url)
  const name = url.searchParams.get('n') || ''
  const w = Math.min(1200, Math.max(200, Number(url.searchParams.get('w')) || 800))
  const fallback = new Response(null, { status: 302, headers: { location: '/img/nophoto.svg', 'cache-control': 'no-store' } })
  if (!PHOTO_RE.test(name)) return fallback
  const s = store()
  const cacheKey = `photo/${await sha1(name + '|' + w)}`
  const cached = await s.get(cacheKey, { type: 'json' })
  const redirect = uri => new Response(null, { status: 302, headers: { location: uri, 'cache-control': 'private, max-age=604800' } })
  if (cached && Date.now() - cached.ts < 25 * 24 * 3600 * 1000) return redirect(cached.uri)
  if ((await getPhotoUsage()) >= PHOTO_BUDGET()) return fallback
  const key = env('GOOGLE_PLACES_KEY')
  const res = await fetchImpl(`https://places.googleapis.com/v1/${name}/media?maxWidthPx=${w}&skipHttpRedirect=true`, {
    headers: { 'X-Goog-Api-Key': key },
  })
  await bumpPhotoUsage()
  if (!res.ok) return fallback
  const { photoUri } = await res.json()
  if (!photoUri) return fallback
  await s.setJSON(cacheKey, { uri: photoUri, ts: Date.now() })
  return redirect(photoUri)
}

export async function kickSync(origin) {
  const st = await getSyncState()
  if (st && (st.schema || 1) === SCHEMA && !st.jobs.length && st.completedAt && Date.now() - st.completedAt < 30 * 24 * 3600 * 1000) return { kicked: false, reason: 'up to date' }
  if (st?.budgetHit && st.month === new Date().toISOString().slice(0, 7)) return { kicked: false, reason: 'monthly budget used' }
  const lock = await store().get('lock/sync', { type: 'json' })
  if (lock && lock.until > Date.now()) return { kicked: false, reason: 'running' }
  const r = await fetch(`${origin}/bg/sync`, { method: 'POST', headers: { 'x-sync-token': env('SYNC_TOKEN') || '' } })
  return { kicked: r.status === 202, status: r.status }
}

export async function handleApi(req) {
  const url = new URL(req.url)
  const path = url.pathname.replace(/^\/api\/?/, '')
  const method = req.method

  if (path === 'photo' && method === 'GET') {
    if (!authorized(req)) return new Response('forbidden', { status: 403 })
    return handlePhoto(req)
  }
  if (path === 'auth' && method === 'POST') {
    return authorized(req) ? json({ ok: true }) : json({ ok: false }, 401)
  }
  if (!authorized(req)) return json({ error: 'wrong passphrase' }, 401)

  if (path === 'status' && method === 'GET') {
    const [spots, st, photos, state] = await Promise.all([getSpots(), getSyncState(), getPhotoUsage(), getState()])
    const lock = await store().get('lock/sync', { type: 'json' })
    return json({
      spots: Object.keys(spots).length,
      roster: Object.keys(state.roster).length,
      sync: st ? { jobsLeft: st.jobs.length, ent: st.ent, ids: st.ids, completedAt: st.completedAt || null, budgetHit: !!st.budgetHit, running: !!(lock && lock.until > Date.now()) } : null,
      photos: { used: photos, budget: PHOTO_BUDGET() },
    })
  }

  if (path === 'sync/kick' && method === 'POST') {
    return json(await kickSync(url.origin))
  }

  if (path === 'deck' && method === 'GET') {
    const n = Math.min(20, Number(url.searchParams.get('n')) || 8)
    const exclude = new Set((url.searchParams.get('exclude') || '').split(',').filter(Boolean))
    const [spots, state] = await Promise.all([getSpots(), getState()])
    const { deck, unseen } = buildDeck(spots, state, exclude)
    return json({ cards: deck.slice(0, n).map(c => present(c, state.left[c.id] ? { seenBefore: true } : {})), remaining: deck.length, unseen, total: Object.keys(spots).length })
  }

  if (path === 'swipe' && method === 'POST') {
    const { id, dir } = await req.json()
    if (!id || !['left', 'right'].includes(dir)) return json({ error: 'bad request' }, 400)
    await updateState(st => {
      if (dir === 'left') { st.left[id] = Date.now(); delete st.roster[id] }
      else { st.roster[id] = { addedAt: Date.now(), visited: false, rating: null, note: '' }; delete st.left[id] }
    })
    return json({ ok: true })
  }

  if (path === 'unswipe' && method === 'POST') {
    const { id } = await req.json()
    await updateState(st => { delete st.left[id]; delete st.roster[id] })
    return json({ ok: true })
  }

  if (path === 'roster' && method === 'GET') {
    const [spots, state] = await Promise.all([getSpots(), getState()])
    const items = Object.entries(state.roster)
      .map(([id, entry]) => ({ spot: spots[id] ? present(spots[id]) : { id, name: 'Unknown spot' }, entry }))
      .sort((a, b) => (a.entry.visited - b.entry.visited) || (b.entry.addedAt - a.entry.addedAt))
    return json({ items })
  }

  if (path === 'roster' && method === 'PATCH') {
    const { id, visited, rating, note } = await req.json()
    const entry = await updateState(st => {
      const e = st.roster[id]
      if (!e) return null
      if (visited !== undefined) { e.visited = !!visited; e.visitedAt = visited ? Date.now() : null }
      if (rating !== undefined) e.rating = rating === null ? null : Math.max(1, Math.min(5, Number(rating)))
      if (note !== undefined) e.note = String(note).slice(0, 500)
      return { ...e }
    })
    return entry ? json({ entry }) : json({ error: 'not in roster' }, 404)
  }

  if (path === 'roster' && method === 'DELETE') {
    const id = url.searchParams.get('id')
    // removed from roster → goes to the back of the line
    await updateState(st => { delete st.roster[id]; st.left[id] = Date.now() })
    return json({ ok: true })
  }

  if (path === 'menu' && method === 'GET') {
    const id = url.searchParams.get('id')
    const spot = (await getSpots())[id]
    if (!spot) return json({ error: 'unknown spot' }, 404)
    return json(await findMenu(spot), 200, { 'cache-control': 'private, max-age=86400' })
  }

  return json({ error: 'not found' }, 404)
}

// ---- menu: look for a menu link on the spot's own website (free), else a menu photo search ----
const MENU_RE = /(speisekarte|menu|menü|karte|carte|food|getränke|drinks|essen|gerichte|mittagstisch|lunch)/i
export function menuFromHtml(html, base) {
  const links = []
  for (const m of html.matchAll(/<a\b[^>]*href\s*=\s*["']([^"'#]+)["'][^>]*>([\s\S]{0,200}?)<\/a>/gi)) {
    const href = m[1].trim(), text = m[2].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()
    if (/^(mailto|tel|javascript):/i.test(href)) continue
    let score = 0
    if (/speisekarte|menu|menü|carte/i.test(text)) score += 3
    else if (MENU_RE.test(text)) score += 1
    if (/speisekarte|menu|menü|karte|carte/i.test(href)) score += 2
    if (/\.pdf($|\?)/i.test(href) && score) score += 1
    if (/wein|wine|getränke|drinks/i.test(text) && !/speise|menu|food/i.test(text)) score -= 1
    if (score >= 2) { try { links.push({ url: new URL(href, base).href, score }) } catch {} }
  }
  links.sort((a, b) => b.score - a.score)
  return links[0]?.url || null
}

export async function findMenu(spot, { fetchImpl = fetch } = {}) {
  const fallback = `https://www.google.com/search?tbm=isch&q=${encodeURIComponent(`${spot.name} Frankfurt Speisekarte`)}`
  if (!spot.web || !/^https?:\/\//i.test(spot.web)) return { url: fallback, kind: 'photos' }
  const s = store()
  const key = `menu/${spot.id}`
  const cached = await s.get(key, { type: 'json' })
  if (cached && Date.now() - cached.ts < 30 * 24 * 3600 * 1000) return cached.result
  let result = { url: fallback, kind: 'photos' }
  try {
    const ctrl = new AbortController()
    const timer = setTimeout(() => ctrl.abort(), 5000)
    const res = await fetchImpl(spot.web, { signal: ctrl.signal, redirect: 'follow', headers: { 'user-agent': 'Mozilla/5.0 (compatible; FoodyFFM/1.0)', accept: 'text/html' } })
    clearTimeout(timer)
    if (res.ok && /html/i.test(res.headers.get('content-type') || 'text/html')) {
      const html = (await res.text()).slice(0, 1_500_000)
      const url = menuFromHtml(html, res.url || spot.web)
      if (url) result = { url, kind: 'website' }
    }
  } catch {}
  await s.setJSON(key, { ts: Date.now(), result })
  return result
}
