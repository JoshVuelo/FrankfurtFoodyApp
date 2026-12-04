import test from 'node:test'
import assert from 'node:assert/strict'
import { memStore, fakeGoogle } from './helpers.mjs'
import { setStoreForTests } from '../lib/store.mjs'
import { runSync } from '../lib/sync.mjs'
import { vibeSummary, estimatePerPerson, cleanWords } from '../lib/vibe.mjs'
import { menuFromHtml, present } from '../lib/api.mjs'

test('vibe summary splits praise and complaints', () => {
  const v = vibeSummary(['Das Essen war super lecker. Leider etwas überteuert.', 'Cozy atmosphere, but the service was slow.'])
  assert.match(v.text, /praise the food and the atmosphere/)
  assert.match(v.text, /complain about .*prices/)
  assert.equal(v.aspects.find(a => a.aspect === 'service').sentiment, 'neg')
})

test('per-person estimate', () => {
  assert.deepEqual(estimatePerPerson({ price: 2, type: 'Italian restaurant' }).eur, 25)
  assert.equal(estimatePerPerson({ price: 2, type: 'Cocktail bar' }).basis, '2 drinks')
  assert.equal(estimatePerPerson({ priceRange: { start: 10, end: 20 }, price: 2, type: 'Restaurant' }).eur, 20)
  assert.equal(estimatePerPerson({ type: 'Restaurant' }), null)
})

test('cleanWords drops untranslated German and apostrophes from EN', () => {
  const w = cleanWords({ en: [['delicious', 3], ['besitzer', 1], ["couldn't", 1], ['gemütlich', 1]], de: [['besitzer', 1]] })
  assert.deepEqual(w.en.map(x => x[0]), ['delicious'])
})

test('menu link found on a website', () => {
  const html = '<nav><a href="/">Home</a><a href="/about">Über uns</a><a href="/speisekarte">Speisekarte</a><a href="/wein.pdf">Weinkarte</a></nav>'
  assert.equal(menuFromHtml(html, 'https://example.de/'), 'https://example.de/speisekarte')
  assert.equal(menuFromHtml('<a href="/kontakt">Kontakt</a>', 'https://example.de/'), null)
})

test('old spots get presented with vibe + price; schema bump refreshes them', async () => {
  const s = memStore(); setStoreForTests(s)
  const old = { id: 'X', name: 'Old', type: 'Restaurant', price: 1, words: { en: [['tasty', 2]], de: [] }, snippets: [{ text: 'Great food, friendly staff' }], photos: [] }
  const p = present(old)
  assert.ok(p.vibe.text && p.pp.eur > 0 && !('snippets' in p))

  const g = fakeGoogle(200)
  await runSync({ key: 'k', deadline: Date.now() + 60000, fetchImpl: g.fetchImpl, log: () => {} })
  // simulate spots + sync state from the previous schema
  const spots = await s.get('spots', { type: 'json' })
  for (const sp of Object.values(spots)) delete sp.v
  await s.setJSON('spots', spots)
  const st = await s.get('sync', { type: 'json' }); delete st.schema; await s.setJSON('sync', st)
  const before = g.calls.full
  await runSync({ key: 'k', deadline: Date.now() + 60000, fetchImpl: g.fetchImpl, log: () => {} })
  assert.ok(g.calls.full > before, 'refetched')
  const after = await s.get('spots', { type: 'json' })
  assert.ok(Object.values(after).every(sp => sp.v === 2 && sp.vibe))
})
