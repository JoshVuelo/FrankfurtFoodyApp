import test from 'node:test'
import assert from 'node:assert/strict'
import { memStore, fakeGoogle } from './helpers.mjs'
import { setStoreForTests } from '../lib/store.mjs'
import { runSync, initialJobs } from '../lib/sync.mjs'
import { topWords } from '../lib/words.mjs'
import { estimateNewness } from '../lib/places.mjs'

const s = memStore()
setStoreForTests(s)
process.env.APP_PASSPHRASE = 'Secret-Pass'
const { handleApi } = await import('../lib/api.mjs')
const call = (path, opts = {}) => handleApi(new Request(`https://x.test/api/${path}`, { ...opts, headers: { 'x-pass': 'secret-pass', ...(opts.headers || {}) } }))

test('words: vibe words, stopwords removed', () => {
  const w = topWords(['Cozy atmosphere and amazing ramen', 'cozy spot, tasty ramen, friendly staff'], 'en')
  assert.deepEqual(w.slice(0, 2).map(x => x[0]).sort(), ['cozy', 'ramen'])
  const de = topWords(['Sehr gemütlich und leckere Ramen', 'gemütlich, leckere Brühe'], 'de')
  assert.equal(de[0][0].length > 3, true)
  assert.ok(!de.map(x => x[0]).includes('sehr'))
})

test('newness estimate', () => {
  const now = Date.now(), mo = 30.44 * 864e5
  assert.equal(estimateNewness({ reviewTimes: [now - 3 * mo], count: 20, now }).tag, 'new')
  assert.equal(estimateNewness({ reviewTimes: [now - 60 * mo], count: 900, now }).tag, 'classic')
  assert.equal(estimateNewness({ reviewTimes: [now - 15 * mo], count: 120, now }).tag, 'fresh')
})

test('sync collects Frankfurt spots within budget, splitting dense tiles', async () => {
  const g = fakeGoogle(900)
  const r1 = await runSync({ key: 'k', deadline: Date.now() + 60000, entBudget: 850, fetchImpl: g.fetchImpl, log: () => {} })
  const spots = await s.get('spots', { type: 'json' })
  const expected = g.places.filter(p => !/Offenbach/.test(p.formattedAddress)).length
  assert.equal(Object.keys(spots).length, expected, 'every Frankfurt place found, Offenbach dropped')
  assert.equal(r1.jobsLeft, 0)
  assert.ok(g.calls.full <= 850, `billable calls ${g.calls.full}`)
  const sample = Object.values(spots)[0]
  assert.ok(sample.words.en.length && sample.words.de.length, 'both word clouds')
  console.log(`initial jobs ${initialJobs().length}, free calls ${g.calls.ids}, billable ${g.calls.full}, spots ${expected}`)
  // second run: nothing stale → no billable calls
  const before = g.calls.full
  await runSync({ key: 'k', deadline: Date.now() + 60000, fetchImpl: g.fetchImpl, log: () => {} })
  assert.equal(g.calls.full, before)
})

test('budget stops the sync and resumes later', async () => {
  const s2 = memStore(); setStoreForTests(s2)
  const g = fakeGoogle(900)
  const r = await runSync({ key: 'k', deadline: Date.now() + 60000, entBudget: 20, fetchImpl: g.fetchImpl, log: () => {} })
  assert.ok(r.budgetHit && r.jobsLeft > 0 && g.calls.full <= 20)
  setStoreForTests(s)
})

test('auth required', async () => {
  const r = await handleApi(new Request('https://x.test/api/deck'))
  assert.equal(r.status, 401)
})

test('deck → swipe left goes to back, right goes to roster', async () => {
  let d = await (await call('deck?n=3')).json()
  assert.equal(d.cards.length, 3)
  const [a, b] = d.cards
  await call('swipe', { method: 'POST', body: JSON.stringify({ id: a.id, dir: 'left' }) })
  await call('swipe', { method: 'POST', body: JSON.stringify({ id: b.id, dir: 'right' }) })
  d = await (await call('deck?n=2000')).json()
  const ids = d.cards.map(c => c.id)
  assert.ok(!ids.includes(b.id), 'right-swiped not in deck')
  d = await (await call(`deck?n=20`)).json()
  assert.ok(!d.cards.slice(0, 5).some(c => c.id === a.id), 'left-swiped not at front')
  assert.equal(d.unseen, d.total - 2)
  const roster = await (await call('roster')).json()
  assert.equal(roster.items[0].spot.id, b.id)
  const p = await (await call('roster', { method: 'PATCH', body: JSON.stringify({ id: b.id, visited: true, rating: 4 }) })).json()
  assert.equal(p.entry.rating, 4)
  await call(`roster?id=${b.id}`, { method: 'DELETE' })
  assert.equal((await (await call('roster')).json()).items.length, 0)
})

test('left-swiped spot is last in line once all others seen', async () => {
  const { cards } = await (await call('deck?n=1')).json()
  await call('swipe', { method: 'POST', body: JSON.stringify({ id: cards[0].id, dir: 'left' }) })
  const st = JSON.parse(s._m.get('state').d)
  const spots = JSON.parse(s._m.get('spots').d)
  const { buildDeck } = await import('../lib/api.mjs')
  const { deck } = buildDeck(spots, st)
  assert.equal(deck.at(-1).id, cards[0].id)
})

test('photo proxy respects budget and caches', async () => {
  let n = 0
  const { handlePhoto } = await import('../lib/api.mjs')
  const f = async () => { n++; return new Response(JSON.stringify({ photoUri: 'https://lh3.googleusercontent.com/x' })) }
  const req = () => new Request('https://x.test/api/photo?n=places/P1/photos/abc1&w=800&k=secret-pass')
  let r = await handlePhoto(req(), { fetchImpl: f })
  assert.equal(r.headers.get('location'), 'https://lh3.googleusercontent.com/x')
  r = await handlePhoto(req(), { fetchImpl: f })
  assert.equal(n, 1, 'second request served from cache')
  r = await handlePhoto(new Request('https://x.test/api/photo?n=../../evil'), { fetchImpl: f })
  assert.equal(r.headers.get('location'), '/img/nophoto.svg')
})
