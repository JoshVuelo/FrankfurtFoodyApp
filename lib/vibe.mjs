// Free, rule-based "what people say" summary + per-person price estimate.

// word-boundary that also works for ä/ö/ü/ß
const rx = alt => new RegExp(`(?<![\\p{L}])(?:${alt})(?![\\p{L}])`, 'iu')

const ASPECTS = {
  food: rx(String.raw`food|dish|dishes|meal|taste|tasty|flavou?r|delicious|menu|portion|portions|pizza|pasta|burger|ramen|sushi|curry|steak|noodles?|bread|cake|dessert|breakfast|brunch|lunch|dinner|vegan|vegetarian|essen|gericht|gerichte|geschmack|lecker|köstlich|portion|portionen|speisen|frühstück|kuchen|brot|schnitzel|fleisch`),
  drinks: rx(String.raw`drinks?|cocktails?|beer|beers|wine|wines|coffee|espresso|cappuccino|latte|tea|apfelwein|ebbelwoi|getränke|bier|wein|kaffee|cocktail|tee|saft`),
  service: rx(String.raw`service|staff|waiter|waitress|owner|team|friendly|welcoming|rude|attentive|bedienung|personal|service|kellner|kellnerin|inhaber|freundlich|unfreundlich|aufmerksam|chef`),
  atmosphere: rx(String.raw`atmosphere|ambien(?:ce|t)|vibe|cozy|cosy|interior|decor|music|terrace|garden|view|loud|noisy|quiet|romantic|atmosphäre|ambiente|gemütlich|einrichtung|musik|terrasse|garten|laut|ruhig|flair`),
  value: rx(String.raw`price|prices|priced|pricey|expensive|cheap|affordable|value|worth|overpriced|preis|preise|teuer|günstig|billig|preiswert|preis-leistung|überteuert`),
  wait: rx(String.raw`wait|waited|waiting|queue|slow|quick|fast|busy|crowded|reservation|book|warten|wartezeit|langsam|schnell|voll|reservieren|reservierung`),
}
const LABEL = { food: 'the food', drinks: 'the drinks', service: 'the service', atmosphere: 'the atmosphere', value: 'the prices', wait: 'waiting times' }

const POS = rx(String.raw`great|good|excellent|amazing|awesome|delicious|tasty|fresh|friendly|lovely|nice|perfect|best|cozy|cosy|beautiful|fantastic|wonderful|recommend|authentic|affordable|cheap|reasonable|worth|quick|fast|attentive|welcoming|super|top|lecker|köstlich|frisch|freundlich|toll|super|klasse|hervorragend|ausgezeichnet|perfekt|gemütlich|schön|empfehlen|empfehlenswert|authentisch|günstig|preiswert|schnell|aufmerksam|herzlich|sehr gut|gut`)
const NEG = rx(String.raw`bad|terrible|awful|rude|slow|cold|bland|overpriced|expensive|pricey|dirty|disappointing|disappointed|mediocre|loud|noisy|crowded|unfriendly|never again|worst|poor|small portions?|schlecht|unfreundlich|langsam|kalt|fad|teuer|überteuert|enttäuscht|enttäuschend|dreckig|laut|leider|nie wieder|mittelmäßig`)
const NEGATE = rx(String.raw`not|no|never|wasn't|isn't|nicht|kein|keine|nie`)

export function vibeSummary(docs) {
  const tally = {}
  for (const doc of docs) {
    for (const sentence of String(doc || '').split(/[.!?\n,;]+|\s(?=(?:but|aber|jedoch|leider|although|obwohl|however)\s)/i)) {
      const s = sentence.trim()
      if (s.length < 4) continue
      let pos = POS.test(s), neg = NEG.test(s)
      if (NEGATE.test(s) && pos && !neg) { pos = false; neg = true }
      if (!pos && !neg) continue
      for (const [aspect, re] of Object.entries(ASPECTS)) {
        if (!re.test(s)) continue
        tally[aspect] ||= { pos: 0, neg: 0 }
        if (pos) tally[aspect].pos++
        if (neg) tally[aspect].neg++
      }
    }
  }
  const aspects = Object.entries(tally)
    .map(([aspect, t]) => ({ aspect, label: LABEL[aspect], n: t.pos + t.neg,
      sentiment: t.pos && t.neg ? 'mixed' : t.pos ? 'pos' : 'neg' }))
    .sort((a, b) => b.n - a.n)
  if (!aspects.length) return { text: null, aspects: [] }
  const loved = aspects.filter(a => a.sentiment === 'pos').map(a => a.label)
  const mixed = aspects.filter(a => a.sentiment === 'mixed').map(a => a.label)
  const bad = aspects.filter(a => a.sentiment === 'neg').map(a => a.label)
  const list = arr => arr.length > 1 ? `${arr.slice(0, -1).join(', ')} and ${arr.at(-1)}` : arr[0]
  const parts = []
  if (loved.length) parts.push(`People praise ${list(loved)}.`)
  if (mixed.length) parts.push(`Opinions are mixed on ${list(mixed)}.`)
  if (bad.length) parts.push(`Some complain about ${list(bad)}.`)
  return { text: parts.join(' '), aspects }
}

// German review text sometimes comes back untranslated in the "English" text.
export function cleanWords(words) {
  const de = new Set((words?.de || []).map(w => w[0]))
  const en = (words?.en || []).filter(([w]) => !de.has(w) && !/[äöüß']/.test(w))
  const deClean = (words?.de || []).filter(([w]) => !/'/.test(w))
  return { en, de: deClean }
}

const isBar = t => /bar|pub|night_club|brewery|lounge|wine/i.test(t || '')
const isCafe = t => /cafe|café|coffee|bakery|bäckerei|ice_cream|dessert|tea|confectionery|pastry|donut|bagel/i.test(t || '')

/**
 * Rough € for one person: a meal + one drink, or two drinks at a bar.
 * Uses Google's per-person price range when we have it, otherwise the price level.
 */
export function estimatePerPerson({ priceRange, price, type, types }) {
  const kind = isBar(type) || (types || []).some(isBar) ? 'bar' : isCafe(type) || (types || []).some(isCafe) ? 'cafe' : 'food'
  const drink = { bar: [0, 5, 8, 12, 18], cafe: [0, 3.5, 4.5, 6, 8], food: [0, 3.5, 5, 7, 10] }
  if (priceRange && (priceRange.start || priceRange.end)) {
    const mid = priceRange.end ? (priceRange.start + priceRange.end) / 2 : priceRange.start * 1.2
    const lvl = price || 2
    const total = kind === 'bar' ? Math.max(mid, 2 * drink.bar[lvl]) : mid + drink[kind][lvl]
    return { eur: roundEur(total), basis: kind === 'bar' ? '2 drinks' : 'meal + drink', source: 'range' }
  }
  if (!price) return null
  const meal = { food: [0, 11, 20, 38, 75], cafe: [0, 6, 10, 16, 25], bar: [0, 0, 0, 0, 0] }
  const total = kind === 'bar' ? 2 * drink.bar[price] : meal[kind][price] + drink[kind][price]
  return { eur: roundEur(total), basis: kind === 'bar' ? '2 drinks' : kind === 'cafe' ? 'snack + drink' : 'meal + drink', source: 'level' }
}
const roundEur = n => (n < 20 ? Math.round(n) : Math.round(n / 5) * 5)
