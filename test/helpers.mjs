export function memStore() {
  const m = new Map(); let v = 0
  return {
    _m: m,
    async get(k, o) { const e = m.get(k); return e ? (o?.type === 'json' ? JSON.parse(e.d) : e.d) : null },
    async getWithMetadata(k, o = {}) {
      const e = m.get(k); if (!e) return null
      if (o.etag && o.etag === e.etag) return { data: null, etag: e.etag, metadata: {} }
      return { data: o.type === 'json' ? JSON.parse(e.d) : e.d, etag: e.etag, metadata: {} }
    },
    async setJSON(k, val, o = {}) {
      const e = m.get(k)
      if (o.onlyIfNew && e) return { modified: false }
      if (o.onlyIfMatch && (!e || e.etag !== o.onlyIfMatch)) return { modified: false }
      const etag = `"${++v}"`; m.set(k, { d: JSON.stringify(val), etag }); return { modified: true, etag }
    },
    async delete(k) { m.delete(k) },
  }
}

// Fake Places API: a deterministic set of places spread over Frankfurt, denser in the centre.
export function fakeGoogle(nPlaces = 900) {
  const places = []
  let seed = 42
  const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648)
  for (let i = 0; i < nPlaces; i++) {
    const centre = rnd() < 0.6
    const lat = centre ? 50.105 + (rnd() - 0.5) * 0.03 : 50.055 + rnd() * 0.12
    const lng = centre ? 8.68 + (rnd() - 0.5) * 0.04 : 8.52 + rnd() * 0.28
    const kind = ['restaurant', 'cafe', 'bar', 'bakery', 'meal_takeaway'][i % 5]
    places.push({
      id: `P${i}`, displayName: { text: `Spot ${i} Bistro` }, formattedAddress: i % 17 === 0 ? 'Offenbach am Main' : `Straße ${i}, 60311 Frankfurt am Main, Germany`,
      shortFormattedAddress: `Straße ${i}`, location: { latitude: lat, longitude: lng }, types: [kind, 'food', 'point_of_interest'],
      primaryType: kind, primaryTypeDisplayName: { text: kind }, rating: 3.5 + rnd() * 1.5, userRatingCount: Math.floor(rnd() * 2000),
      businessStatus: 'OPERATIONAL', googleMapsUri: `https://maps.google.com/?cid=${i}`,
      photos: [{ name: `places/P${i}/photos/abc${i}`, authorAttributions: [{ displayName: 'Anna' }] }],
      reviews: [
        { publishTime: new Date(Date.now() - rnd() * 4e10).toISOString(), rating: 5, text: { text: 'Cozy atmosphere, amazing ramen and friendly staff. The broth was rich and the noodles perfect.' }, originalText: { text: 'Gemütliche Atmosphäre, leckere Ramen und freundliches Personal. Die Brühe war kräftig.', languageCode: 'de' }, authorAttribution: { displayName: 'Max' } },
        { publishTime: new Date(Date.now() - rnd() * 4e10).toISOString(), rating: 4, text: { text: 'Cozy little place with friendly service and tasty ramen.' }, originalText: { text: 'Cozy little place with friendly service and tasty ramen.', languageCode: 'en' }, authorAttribution: { displayName: 'Jo' } },
      ],
    })
  }
  const calls = { ids: 0, full: 0 }
  const fetchImpl = async (url, opts) => {
    const body = JSON.parse(opts.body)
    const mask = opts.headers['X-Goog-FieldMask']
    const r = body.locationRestriction.rectangle
    const kindFor = q => ({ restaurant: 'restaurant', cafe: 'cafe', bar: 'bar', bakery: 'bakery' }[q] || 'meal_takeaway')
    const hits = places.filter(p => p.primaryType === kindFor(body.textQuery) &&
      p.location.latitude >= r.low.latitude && p.location.latitude < r.high.latitude &&
      p.location.longitude >= r.low.longitude && p.location.longitude < r.high.longitude).slice(0, 60)
    const start = body.pageToken ? Number(body.pageToken) : 0
    const page = hits.slice(start, start + 20)
    const next = start + 20 < hits.length ? String(start + 20) : undefined
    mask === 'places.id,nextPageToken' ? calls.ids++ : calls.full++
    const out = mask === 'places.id,nextPageToken' ? page.map(p => ({ id: p.id })) : page
    return new Response(JSON.stringify({ places: out, nextPageToken: next }), { status: 200 })
  }
  return { places, calls, fetchImpl }
}
