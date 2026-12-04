// Turns a handful of review texts into a short "vibe" word list per language.

const STOP_EN = new Set(`a about above after again against all also always am an and any are aren as at be because been before
being below between both but by can could did do does doing don down during each even ever every few for from further get got
had has have having he her here hers him his how however i if in into is isn it its itself just like made make many me might
more most much must my myself never no nor not now of off on once one only or other our ours out over own place places really
same she should since so some still such than that the their theirs them then there these they thing things this those through
to too under until up us very was wasn we well went were what when where which while who whom why will with without would
you your yours yourself definitely highly recommend recommended visit visited back come came time times go going went way
again lot lots bit little sure try tried order ordered restaurant frankfurt germany food drink drinks there's it's we've i've
didn't don't can't wasn't isn't they're you're i'm we're that's here's also overall absolutely totally quite pretty especially
actually probably maybe usually around another first second next last everything something anything nothing everyone someone
star stars review reviews experience experiences people person guys friend friends wife husband family table tables minutes
spot location area city price prices euro euros eur served serve serving offer offers offered found find know think thought
felt feel feels look looked looks want wanted need needed take took give gave say said tell told best better good great nice
amazing really very`.split(/\s+/))

const STOP_DE = new Set(`aber alle allem allen aller alles als also am an ander andere anderem anderen anderer anderes anders auch auf
aus bei beim bin bis bist da damit dann das dass dein deine dem den denn der des dessen deshalb die dies diese diesem diesen dieser
dieses doch dort du durch ein eine einem einen einer eines einfach einige einmal er es etwas euch euer eure für gab gibt ging habe
haben hat hatte hatten hier hin hinter ich ihm ihn ihnen ihr ihre im immer in ins ist ja jede jedem jeden jeder jedes jedoch jetzt
kann kein keine keinem keinen keiner können könnte machen macht man manche mehr mein meine mich mir mit muss musste nach nicht
nichts noch nun nur ob oder ohne schon sehr sein seine sich sie sind so solche soll sollte sondern sonst über um und uns unser
unsere unter viel viele vom von vor war waren warst was weg weil weiter welche welchem welchen welcher welches wenn wer werde
werden wie wieder will wir wird wirklich wo wollen wollte würde würden zu zum zur zwar zwischen essen restaurant frankfurt lokal
laden mal gerne gern immer wieder kommen komme kommt gekommen gehen gegangen besuch besucht besuchen empfehlen empfehlung
empfehlenswert absolut total ganz echt richtig wirklich etwas einfach leider dabei danach davor dafür dazu daher deren denen
diesmal heute gestern morgen uhr minuten euro preis preise gibt gab gab's hatten haben sterne stern bewertung bewertungen tisch
tische freund freunde freundin familie personen leute gut gute guter gutes super toll sehr schön schöne schöner schönes`.split(/\s+/))

const GENERIC = new Set(['food', 'essen', 'place', 'lokal', 'restaurant', 'café', 'cafe', 'bar', 'frankfurt'])

export function tokenize(text) {
  return (text || '')
    .toLowerCase()
    .replace(/[’']/g, "'")
    .split(/[^\p{L}']+/u)
    .map(t => t.replace(/^'+|'+$/g, '').replace(/'s$/, ''))
    .filter(t => t.length >= 4 && !/^\d/.test(t) && !t.includes("'"))
}

/**
 * docs: array of strings. Returns [[word, weight], ...] best first.
 * Weight = term count + bonus for appearing in several docs (more "consensus").
 */
export function topWords(docs, lang, exclude = new Set(), limit = 10) {
  const stop = lang === 'de' ? STOP_DE : STOP_EN
  const count = new Map()
  const docFreq = new Map()
  for (const doc of docs) {
    const seen = new Set()
    for (const t of tokenize(doc)) {
      if (stop.has(t) || GENERIC.has(t) || exclude.has(t)) continue
      count.set(t, (count.get(t) || 0) + 1)
      if (!seen.has(t)) { seen.add(t); docFreq.set(t, (docFreq.get(t) || 0) + 1) }
    }
  }
  return [...count.entries()]
    .map(([w, c]) => [w, c + (docFreq.get(w) - 1) * 1.5])
    .sort((a, b) => b[1] - a[1] || b[0].length - a[0].length)
    .slice(0, limit)
    .map(([w, s]) => [w, Math.round(s * 10) / 10])
}
