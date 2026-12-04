import { topWords, tokenize } from './words.mjs'
import { vibeSummary } from './vibe.mjs'

// Bump when stored spot fields change: the collector then refreshes spots within the monthly budget.
export const SCHEMA = 2

const API = 'https://places.googleapis.com/v1'

// Billed as "Text Search Essentials (IDs Only)": free and unlimited.
export const IDS_MASK = 'places.id,nextPageToken'

// Billed as "Text Search Enterprise + Atmosphere": 1,000 free requests / month,
// each request returns up to 20 places, so we get up to 20 spots per billable call.
export const FULL_MASK = [
  'places.id', 'places.displayName', 'places.formattedAddress', 'places.shortFormattedAddress',
  'places.location', 'places.types', 'places.primaryType', 'places.primaryTypeDisplayName',
  'places.rating', 'places.userRatingCount', 'places.priceLevel', 'places.businessStatus',
  'places.googleMapsUri', 'places.websiteUri', 'places.photos', 'places.reviews',
  'places.editorialSummary', 'places.reviewSummary', 'places.priceRange', 'nextPageToken',
].join(',')

export async function textSearch({ key, query, rect, mask, pageToken, fetchImpl = fetch }) {
  const body = {
    textQuery: query,
    pageSize: 20,
    languageCode: 'en',
    regionCode: 'DE',
    locationRestriction: {
      rectangle: {
        low: { latitude: rect[0], longitude: rect[1] },
        high: { latitude: rect[2], longitude: rect[3] },
      },
    },
  }
  if (pageToken) body.pageToken = pageToken
  const res = await fetchImpl(`${API}/places:searchText`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Goog-Api-Key': key, 'X-Goog-FieldMask': mask },
    body: JSON.stringify(body),
  })
  if (!res.ok) {
    const text = await res.text()
    const err = new Error(`Places textSearch ${res.status}: ${text.slice(0, 300)}`)
    err.status = res.status
    throw err
  }
  const json = await res.json()
  return { places: json.places || [], nextPageToken: json.nextPageToken || null }
}

const FOOD_TYPES = new Set(['restaurant', 'food', 'cafe', 'bar', 'bakery', 'pub', 'wine_bar', 'coffee_shop',
  'meal_takeaway', 'meal_delivery', 'ice_cream_shop', 'night_club', 'cafeteria', 'confectionery', 'deli',
  'dessert_shop', 'juice_shop', 'tea_house', 'brewery', 'bistro', 'brunch_restaurant', 'food_court',
  'cocktail_bar', 'beer_garden', 'snack_bar', 'chocolate_shop', 'donut_shop', 'bagel_shop', 'winery', 'brewpub',
  'karaoke', 'lounge_bar', 'sports_bar', 'hookah_bar', 'irish_pub', 'gastropub', 'candy_store', 'pastry_shop'])

export function isFoodSpot(p) {
  const types = p.types || []
  if (p.businessStatus && p.businessStatus !== 'OPERATIONAL') return false
  if (!/Frankfurt am Main/i.test(p.formattedAddress || '')) return false
  return types.some(t => FOOD_TYPES.has(t) || t.endsWith('_restaurant') || t.endsWith('_bar') || t.endsWith('_cafe'))
}

const PRICE = { PRICE_LEVEL_FREE: 0, PRICE_LEVEL_INEXPENSIVE: 1, PRICE_LEVEL_MODERATE: 2, PRICE_LEVEL_EXPENSIVE: 3, PRICE_LEVEL_VERY_EXPENSIVE: 4 }
const MONTH = 30.44 * 24 * 3600 * 1000

/**
 * Google does not expose an opening date. We estimate from the oldest of the
 * (max 5) returned reviews plus the total review count.
 */
export function estimateNewness({ reviewTimes, count, firstSeenAt, initialSyncDone, now = Date.now() }) {
  const oldest = reviewTimes.length ? Math.min(...reviewTimes) : null
  const ageMonths = oldest ? (now - oldest) / MONTH : null
  if (initialSyncDone && firstSeenAt && now - firstSeenAt < 3 * MONTH) return { tag: 'new', label: 'Just appeared' }
  if (!count) return { tag: 'new', label: 'Brand new?' }
  if (ageMonths !== null && ageMonths <= 8 && count < 60) return { tag: 'new', label: `New · ~${Math.max(1, Math.round(ageMonths))} mo` }
  if (ageMonths !== null && ageMonths <= 20 && count < 200) return { tag: 'fresh', label: 'Fairly new' }
  if (count >= 1500) return { tag: 'classic', label: 'Institution' }
  if (ageMonths !== null && ageMonths > 36) return { tag: 'classic', label: `Since ≤${new Date(oldest).getFullYear()}` }
  return { tag: 'established', label: 'Established' }
}

export function normalizePlace(p, prev = null, { now = Date.now(), initialSyncDone = false } = {}) {
  const name = p.displayName?.text || 'Unknown'
  const nameTokens = new Set(tokenize(name))
  const reviews = p.reviews || []
  // Google sometimes leaves a review untranslated; only use real English text for the EN words.
  const enDocs = reviews.filter(r => (r.text?.languageCode || 'en').startsWith('en')).map(r => r.text?.text).filter(Boolean)
  const allDocs = reviews.map(r => r.originalText?.text || r.text?.text).filter(Boolean)
  const deDocs = reviews
    .filter(r => (r.originalText?.languageCode || '').startsWith('de'))
    .map(r => r.originalText.text)
  const summary = p.reviewSummary?.text?.text || null
  const editorial = p.editorialSummary?.text || null
  if (summary) enDocs.push(summary)
  if (editorial) enDocs.push(editorial)

  const reviewTimes = reviews.map(r => Date.parse(r.publishTime)).filter(Number.isFinite)
  const firstSeenAt = prev?.firstSeenAt || now
  const count = p.userRatingCount || 0

  const vibe = vibeSummary(allDocs)
  const ratings = reviews.map(r => r.rating).filter(Number.isFinite)
  const pr = p.priceRange
  const priceRange = pr && (pr.startPrice || pr.endPrice)
    ? { start: Number(pr.startPrice?.units || 0), end: pr.endPrice ? Number(pr.endPrice.units) : null }
    : null

  return {
    v: SCHEMA,
    id: p.id,
    name,
    type: p.primaryTypeDisplayName?.text || prettyType(p.primaryType || (p.types || [])[0]),
    address: p.shortFormattedAddress || p.formattedAddress || '',
    lat: p.location?.latitude,
    lng: p.location?.longitude,
    rating: p.rating ?? null,
    count,
    price: p.priceLevel in PRICE ? PRICE[p.priceLevel] : null,
    priceRange,
    types: (p.types || []).filter(t => !['point_of_interest', 'establishment', 'food'].includes(t)).slice(0, 4),
    maps: p.googleMapsUri || null,
    web: p.websiteUri || null,
    photos: (p.photos || []).slice(0, 10).map(ph => ({
      n: ph.name,
      by: (ph.authorAttributions || []).map(a => a.displayName).filter(Boolean).join(', '),
    })),
    words: {
      en: topWords(enDocs, 'en', nameTokens, 10),
      de: topWords(deDocs, 'de', nameTokens, 10),
    },
    summary: summary || editorial,
    summaryIsAi: Boolean(summary),
    vibe: { ...vibe, reviewAvg: ratings.length ? +(ratings.reduce((a, b) => a + b, 0) / ratings.length).toFixed(1) : null, n: ratings.length },
    newness: estimateNewness({ reviewTimes, count, firstSeenAt, initialSyncDone, now }),
    firstSeenAt,
    updatedAt: now,
  }
}

function prettyType(t) {
  if (!t) return 'Spot'
  return t.replace(/_/g, ' ').replace(/^./, c => c.toUpperCase())
}

// Deterministic pseudo-random in [0,1) from a string, so both phones see the same order.
export function hash01(str) {
  let h = 2166136261
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619) }
  return ((h >>> 0) % 100000) / 100000
}

/** Higher = shown earlier. Mostly random, with a push for hidden gems and new spots. */
export function priority(s) {
  let score = hash01(s.id)
  if (s.newness?.tag === 'new') score += 0.7
  else if (s.newness?.tag === 'fresh') score += 0.4
  if (s.rating >= 4.4 && s.count >= 8 && s.count < 250) score += 0.5 // hidden gem
  if (s.rating !== null && s.rating < 3.8 && s.count > 30) score -= 0.4
  if (s.count > 3000) score -= 0.2 // the famous ones will come, just later
  if (!s.photos?.length) score -= 0.3
  return score
}
