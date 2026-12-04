// Foody FFM – client
const $ = (s, el = document) => el.querySelector(s)
const $$ = (s, el = document) => [...el.querySelectorAll(s)]
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))

let PASS = localStorage.getItem('foody-pass') || ''
let CLEAN = localStorage.getItem('foody-clean') === '1' // hide card text to see the full photo
document.body.classList.toggle('clean', CLEAN)
function toggleClean() {
  CLEAN = !CLEAN
  localStorage.setItem('foody-clean', CLEAN ? '1' : '0')
  document.body.classList.toggle('clean', CLEAN)
  $$('.card .eye').forEach(b => (b.textContent = CLEAN ? '👁' : '🙈'))
}
const deck = []            // upcoming cards (deck[0] = top)
const history = []         // [{spot, dir}] for undo
let loadingDeck = false
let rosterCache = []
let rosterFilter = 'togo'
let map, mapLayer
let deckStats = { unseen: 0, total: 0 }
function showCount() {
  $('#deck-count').textContent = deckStats.total ? `${deckStats.unseen.toLocaleString('en')} unseen of ${deckStats.total.toLocaleString('en')}` : ''
}

// ---------- api ----------
async function api(path, opts = {}) {
  const res = await fetch(`/api/${path}`, {
    ...opts,
    headers: { 'content-type': 'application/json', 'x-pass': PASS, ...(opts.headers || {}) },
  })
  if (res.status === 401) { showLogin(); throw new Error('unauthorized') }
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(data.error || `Error ${res.status}`)
  return data
}
const photoUrl = (name, w = 800) => `/api/photo?n=${encodeURIComponent(name)}&w=${w}&k=${encodeURIComponent(PASS)}`

function toast(msg, ms = 2200) {
  const t = $('#toast')
  t.textContent = msg
  t.classList.remove('hidden')
  clearTimeout(toast.t)
  toast.t = setTimeout(() => t.classList.add('hidden'), ms)
}

// ---------- login ----------
function showLogin() {
  $('#app').classList.add('hidden')
  $('#login').classList.remove('hidden')
  $('#pass').focus()
}
$('#login-form').addEventListener('submit', async e => {
  e.preventDefault()
  PASS = $('#pass').value.trim()
  const res = await fetch('/api/auth', { method: 'POST', headers: { 'x-pass': PASS } })
  if (res.ok) {
    localStorage.setItem('foody-pass', PASS)
    $('#login').classList.add('hidden')
    start()
  } else {
    $('#login-error').classList.remove('hidden')
  }
})

// ---------- tabs ----------
$$('.tabbar button').forEach(b => b.addEventListener('click', () => switchTab(b.dataset.tab)))
function switchTab(name) {
  $$('.tabbar button').forEach(b => b.classList.toggle('on', b.dataset.tab === name))
  $$('.tab').forEach(t => t.classList.toggle('active', t.id === `tab-${name}`))
  if (name === 'roster') loadRoster()
  if (name === 'map') showMap()
}

// ---------- card rendering ----------
function stars(r) { return r == null ? '' : `<span class="star">★ ${r.toFixed(1)}</span>` }
function price(spot) {
  if (spot.pp) return `<span class="pp" title="${esc(spot.pp.basis)}">≈ €${spot.pp.eur} pp</span>`
  return spot.price ? `<span>${'€'.repeat(spot.price)}</span>` : ''
}
function count(n) { return `<span>${n ? n.toLocaleString('en') : 'no'} reviews</span>` }
function wordsHtml(words, max = 5) {
  const parts = []
  for (const lang of ['en', 'de']) {
    const list = (words?.[lang] || []).slice(0, max)
    if (!list.length) continue
    const top = list[0][1]
    parts.push(`<div class="words"><span class="lang">${lang.toUpperCase()}</span>` + list.map(([w, s]) =>
      `<span class="w" style="font-size:${(12 + 5 * (s / top)).toFixed(1)}px">${esc(w)}</span>`).join('') + '</div>')
  }
  return parts.join('')
}

function cardEl(spot) {
  const el = document.createElement('div')
  el.className = 'card'
  el.dataset.id = spot.id
  const photos = spot.photos || []
  el.innerHTML = `
    <div class="photo">${photos.length ? `<img alt="" loading="eager">` : `<img alt="" src="/img/nophoto.svg">`}</div>
    ${photos.length > 1 ? `<div class="bars">${photos.map((_, i) => `<i class="${i === 0 ? 'on' : ''}"></i>`).join('')}</div>` : ''}
    <div class="credit"></div>
    <button class="eye" aria-label="Show or hide text">${CLEAN ? '👁' : '🙈'}</button>
    <div class="shade"></div>
    <div class="stamp like">ROSTER</div><div class="stamp nope">LATER</div>
    <div class="info">
      <h2>${esc(spot.name)}</h2>
      <div class="meta">
        <span class="chip ${spot.newness?.tag || ''}">${esc(spot.newness?.label || '')}</span>
        ${stars(spot.rating)} ${count(spot.count)} ${price(spot)}
      </div>
      <div class="meta"><span>${esc(spot.type)}</span><span class="muted">${esc(spot.address)}</span></div>
      ${wordsHtml(spot.words)}
      ${spot.summary || spot.vibe?.text ? `<p class="summary">${esc(spot.summary || spot.vibe.text)}</p>` : ''}
    </div>`
  el._photo = 0
  setPhoto(el, spot, 0)
  return el
}

function setPhoto(el, spot, i) {
  const photos = spot.photos || []
  if (!photos.length) return
  el._photo = i
  $('.photo img', el).src = photoUrl(photos[i].n)
  $$('.bars i', el).forEach((b, j) => b.classList.toggle('on', j <= i))
  $('.credit', el).textContent = photos[i].by ? `📷 ${photos[i].by}` : ''
}

// ---------- deck ----------
async function fillDeck() {
  if (loadingDeck || deck.length >= 4) return
  loadingDeck = true
  try {
    const exclude = deck.map(s => s.id).concat(history.slice(-10).map(h => h.spot.id))
    const data = await api(`deck?n=8&exclude=${exclude.join(',')}`)
    for (const c of data.cards) if (!deck.some(d => d.id === c.id)) deck.push(c)
    deckStats = { unseen: data.unseen, total: data.total }
    showCount()
    renderStack()
    if (!data.total) collecting()
  } catch (e) {
    if (e.message !== 'unauthorized') toast(e.message)
  } finally {
    loadingDeck = false
  }
}

function renderStack() {
  const stack = $('#stack')
  const wanted = deck.slice(0, 2).map(s => s.id)
  $$('.card', stack).forEach(c => { if (!wanted.includes(c.dataset.id)) c.remove() })
  deck.slice(0, 2).reverse().forEach((spot, idxRev) => {
    let el = $(`.card[data-id="${CSS.escape(spot.id)}"]`, stack)
    if (!el) { el = cardEl(spot); stack.appendChild(el) }
    const isTop = spot.id === deck[0].id
    el.classList.toggle('behind', !isTop)
    if (isTop) { stack.appendChild(el); attachDrag(el, spot) }
  })
  const empty = !deck.length
  $('#deck-empty').classList.toggle('hidden', !empty)
  $('#stack').classList.toggle('hidden', empty)
  if (empty && !loadingDeck) $('#deck-empty').innerHTML = '<div>You have seen everything! 🎉<br>Spots you skipped come back here.</div>'
  // preload the next card's first photo
  const next = deck[1]
  if (next?.photos?.length) new Image().src = photoUrl(next.photos[0].n)
}

let collectTimer
async function collecting() {
  $('#stack').classList.add('hidden')
  const box = $('#deck-empty')
  box.classList.remove('hidden')
  const st = await api('status').catch(() => null)
  if (st && !st.sync?.running) api('sync/kick', { method: 'POST' }).catch(() => {})
  box.innerHTML = `<div><b>Collecting Frankfurt's spots…</b><br>${st?.spots || 0} found so far.<br>
    <span class="muted">The first run takes a few minutes. This page refreshes itself.</span></div>`
  clearTimeout(collectTimer)
  collectTimer = setTimeout(() => { if (!deck.length) fillDeck() }, 20000)
}

function swipe(dir) {
  const spot = deck[0]
  if (!spot) return
  const el = $(`.card[data-id="${CSS.escape(spot.id)}"]`)
  if (el) {
    el.classList.add('anim')
    el.style.transform = `translate(${dir === 'right' ? 140 : -140}vw, 40px) rotate(${dir === 'right' ? 30 : -30}deg)`
    $(`.stamp.${dir === 'right' ? 'like' : 'nope'}`, el).style.opacity = 1
    setTimeout(() => el.remove(), 350)
  }
  deck.shift()
  if (deckStats.unseen > 0 && !spot.seenBefore) { deckStats.unseen--; showCount() }
  history.push({ spot, dir })
  if (history.length > 30) history.shift()
  renderStack()
  api('swipe', { method: 'POST', body: JSON.stringify({ id: spot.id, dir }) }).catch(e => toast(`Not saved: ${e.message}`))
  if (dir === 'right') toast(`❤️ ${spot.name} added to your roster`, 1500)
  fillDeck()
}

async function undo() {
  const last = history.pop()
  if (!last) return toast('Nothing to undo')
  await api('unswipe', { method: 'POST', body: JSON.stringify({ id: last.spot.id }) }).catch(() => {})
  deck.unshift(last.spot)
  $$('#stack .card').forEach(c => c.remove())
  renderStack()
}

const SWIPE_MIN = 110
function attachDrag(el, spot) {
  $('.eye', el)?.addEventListener('click', e => { e.stopPropagation(); toggleClean() })
  if (el._drag) return
  el._drag = true
  let x0 = 0, y0 = 0, dx = 0, dy = 0, dragging = false, moved = false
  el.addEventListener('pointerdown', e => {
    if (e.target.closest('.eye')) return
    dragging = true; moved = false; x0 = e.clientX; y0 = e.clientY; dx = dy = 0
    el.classList.remove('anim')
    el.setPointerCapture(e.pointerId)
  })
  el.addEventListener('pointermove', e => {
    if (!dragging) return
    dx = e.clientX - x0; dy = e.clientY - y0
    if (Math.abs(dx) + Math.abs(dy) > 8) moved = true
    if (!moved) return
    el.style.transform = `translate(${dx}px, ${dy * 0.3}px) rotate(${dx / 18}deg)`
    const sure = Math.abs(dx) > 1.6 * Math.abs(dy) ? 1 : 0.3
    $('.stamp.like', el).style.opacity = sure * Math.max(0, Math.min(1, dx / SWIPE_MIN))
    $('.stamp.nope', el).style.opacity = sure * Math.max(0, Math.min(1, -dx / SWIPE_MIN))
  })
  const end = e => {
    if (!dragging) return
    dragging = false
    if (!moved) return e.type === 'pointerup' ? tap(e) : undefined
    // Only count clear sideways swipes that end over the card area, not ones that drift
    // down towards the buttons / tab bar.
    const r = $('#stack').getBoundingClientRect()
    const endedInside = e.clientY < r.bottom + 10
    if (e.type === 'pointerup' && endedInside && Math.abs(dx) > SWIPE_MIN && Math.abs(dx) > 1.6 * Math.abs(dy)) {
      return swipe(dx > 0 ? 'right' : 'left')
    }
    el.classList.add('anim')
    el.style.transform = ''
    $$('.stamp', el).forEach(s => (s.style.opacity = 0))
  }
  el.addEventListener('pointerup', end)
  el.addEventListener('pointercancel', end)

  function tap(e) {
    const r = el.getBoundingClientRect()
    const y = e.clientY - r.top
    if (!CLEAN && y > r.height * 0.55) return openSheet(spot) // tapped the info area
    const n = (spot.photos || []).length
    if (n < 2) return
    const x = e.clientX - r.left
    const i = x < r.width / 3 ? Math.max(0, el._photo - 1) : (el._photo + 1) % n
    setPhoto(el, spot, i)
  }
}

$('#btn-left').addEventListener('click', () => swipe('left'))
$('#btn-right').addEventListener('click', () => swipe('right'))
$('#btn-undo').addEventListener('click', undo)
$('#btn-info').addEventListener('click', () => deck[0] && openSheet(deck[0]))
document.addEventListener('keydown', e => {
  if (!$('#tab-swipe').classList.contains('active') || !$('#sheet').classList.contains('hidden')) return
  if (e.key === 'ArrowLeft') swipe('left')
  if (e.key === 'ArrowRight') swipe('right')
})

// ---------- detail sheet ----------
const SENT = { pos: '👍', mixed: '🤷', neg: '👎' }
function vibeHtml(spot) {
  const v = spot.vibe || {}
  const text = spot.summary || v.text
  const chips = (v.aspects || []).map(a => `<span class="aspect ${a.sentiment}">${SENT[a.sentiment]} ${esc(a.label.replace(/^the /, ''))}</span>`).join('')
  if (!text && !chips) return '<p class="muted">Not enough reviews to sum up yet.</p>'
  return `${text ? `<p class="vibe-text">${esc(text)}</p>` : ''}${chips ? `<div class="aspects">${chips}</div>` : ''}
    ${spot.summaryIsAi ? '<p class="disclaimer">Summarized with Gemini by Google</p>' : `<p class="disclaimer">Summed up from the latest Google reviews${v.reviewAvg ? ` (avg ★ ${v.reviewAvg})` : ''}</p>`}`
}

function openSheet(spot, entry = null) {
  const photos = spot.photos || []
  const menuFallback = `https://www.google.com/search?tbm=isch&q=${encodeURIComponent(spot.name + ' Frankfurt Speisekarte')}`
  $('#sheet-content').innerHTML = `
    <button class="sheet-close" aria-label="Close">✕</button>
    <h3>${esc(spot.name)}</h3>
    <div class="meta"><span class="chip ${spot.newness?.tag || ''}">${esc(spot.newness?.label || '')}</span>
      ${stars(spot.rating)} ${count(spot.count)} ${price(spot)}</div>
    <div class="meta"><span>${esc(spot.type)}</span><span class="muted">${esc(spot.address)}</span></div>
    ${spot.pp ? `<p class="muted">≈ €${spot.pp.eur} per person (${esc(spot.pp.basis)}, rough estimate)</p>` : ''}
    <div class="links">
      <a class="menu" href="${menuFallback}" target="_blank" rel="noopener">📖 Menu</a>
      ${spot.maps ? `<a class="go" href="${esc(spot.maps)}" target="_blank" rel="noopener">Google Maps</a>` : ''}
      ${spot.web ? `<a href="${esc(spot.web)}" target="_blank" rel="noopener">Website</a>` : ''}
    </div>
    ${photos.length ? `<div class="gallery">${photos.map(p => `<img alt="" loading="lazy" src="${photoUrl(p.n)}">`).join('')}</div>` : ''}
    <h4>What people say</h4>${vibeHtml(spot)}
    <h4>Review words</h4>${wordsHtml(spot.words, 10) || '<p class="muted">Not enough reviews yet.</p>'}
    ${spot.maps ? `<p><a class="muted" href="${esc(spot.maps)}" target="_blank" rel="noopener">Read all reviews on Google Maps →</a></p>` : ''}
    ${entry ? `<h4>Our note</h4><textarea class="note" placeholder="What to order, who recommended it…">${esc(entry.note || '')}</textarea>` : ''}
    <p class="disclaimer">Data © Google · newness and € are estimates</p>`
  const note = $('#sheet-content .note')
  if (note) note.addEventListener('change', () => updateEntry(spot.id, { note: note.value }))
  $('#sheet-content .sheet-close').addEventListener('click', closeSheet)
  const menuA = $('#sheet-content a.menu')
  if (spot.web) {
    menuA.classList.add('loading')
    api(`menu?id=${encodeURIComponent(spot.id)}`).then(m => {
      menuA.href = m.url
      if (m.kind === 'photos') menuA.textContent = '📷 Menu photos'
    }).catch(() => {}).finally(() => menuA.classList.remove('loading'))
  } else {
    menuA.textContent = '📷 Menu photos'
  }
  const body = $('.sheet-body')
  body.style.transform = ''
  body.scrollTop = 0
  $('#sheet').classList.remove('hidden')
}

function closeSheet() {
  const body = $('.sheet-body')
  body.style.transition = 'transform .2s ease'
  body.style.transform = 'translateY(100%)'
  setTimeout(() => { $('#sheet').classList.add('hidden'); body.style.transition = ''; body.style.transform = '' }, 200)
}
$('.sheet-backdrop').addEventListener('click', closeSheet)

// Drag the sheet down (from the handle, or anywhere when scrolled to the top) to close it.
;(() => {
  const body = $('.sheet-body')
  let y0 = null, dy = 0
  body.addEventListener('touchstart', e => {
    const onHandle = e.target.closest('.sheet-handle')
    if (body.scrollTop > 0 && !onHandle) { y0 = null; return }
    y0 = e.touches[0].clientY; dy = 0
  }, { passive: true })
  body.addEventListener('touchmove', e => {
    if (y0 === null) return
    dy = e.touches[0].clientY - y0
    if (dy > 0) { body.style.transform = `translateY(${dy}px)`; e.preventDefault() }
  }, { passive: false })
  body.addEventListener('touchend', () => {
    if (y0 === null) return
    y0 = null
    if (dy > 90) closeSheet()
    else { body.style.transition = 'transform .2s ease'; body.style.transform = ''; setTimeout(() => (body.style.transition = ''), 200) }
  })
  $('.sheet-handle').addEventListener('click', closeSheet)
})()

// ---------- vibe check after rating ----------
function vibePrompt(item, stars) {
  const words = [...(item.spot.words?.en || []).slice(0, 6), ...(item.spot.words?.de || []).slice(0, 4)].map(w => w[0])
  const box = $('#vibe')
  $('#vibe-title').textContent = `${'★'.repeat(stars)} for ${item.spot.name}. What's the vibe?`
  $('#vibe-words').innerHTML = words.map(w => `<button class="vw">${esc(w)}</button>`).join('') || '<span class="muted">No review words for this spot.</span>'
  $('#vibe-text').value = ''
  box.classList.remove('hidden')
  $('#vibe-words').onclick = e => { const b = e.target.closest('.vw'); if (b) b.classList.toggle('on') }
  $('#vibe-skip').onclick = () => box.classList.add('hidden')
  $('#vibe-save').onclick = async () => {
    const picked = $$('#vibe-words .vw.on').map(b => b.textContent)
    const own = $('#vibe-text').value.trim()
    box.classList.add('hidden')
    if (!picked.length && !own) return
    const line = `Vibe ${'★'.repeat(stars)}: ${[picked.join(', '), own].filter(Boolean).join(' – ')}`
    const note = item.entry.note ? `${item.entry.note}\n${line}` : line
    await updateEntry(item.spot.id, { note })
    toast('Saved to your note')
  }
}

// ---------- roster ----------
async function loadRoster() {
  try {
    const { items } = await api('roster')
    rosterCache = items
    renderRoster()
    if (map) drawMap()
  } catch (e) { if (e.message !== 'unauthorized') toast(e.message) }
}

$$('.seg button').forEach(b => b.addEventListener('click', () => {
  rosterFilter = b.dataset.filter
  $$('.seg button').forEach(x => x.classList.toggle('on', x === b))
  renderRoster()
}))

function renderRoster() {
  const togo = rosterCache.filter(i => !i.entry.visited)
  const visited = rosterCache.filter(i => i.entry.visited)
  $('#n-togo').textContent = togo.length
  $('#n-visited').textContent = visited.length
  const list = rosterFilter === 'togo' ? togo : visited
  $('#roster-empty').classList.toggle('hidden', list.length > 0)
  $('#roster-empty').textContent = rosterFilter === 'togo'
    ? 'Nothing here yet. Swipe right on spots you want to try.'
    : 'No visits yet. Tap "Been there" on a spot after you go.'
  $('#roster-list').innerHTML = list.map(({ spot, entry }) => `
    <li data-id="${esc(spot.id)}">
      <div class="thumb" style="background-image:url('${spot.photos?.[0] ? photoUrl(spot.photos[0].n) : '/img/nophoto.svg'}')"></div>
      <div class="body">
        <div class="name">${esc(spot.name)}</div>
        <div class="sub">${spot.rating != null ? `★ ${spot.rating.toFixed(1)} · ` : ''}${esc(spot.type || '')} · ${esc(spot.address || '')}</div>
        <div class="row">
          <button class="pill ${entry.visited ? 'done' : ''}" data-act="visited">${entry.visited ? '✓ Been there' : 'Been there?'}</button>
          ${entry.visited ? `<span class="stars">${[1, 2, 3, 4, 5].map(n => `<button data-act="rate" data-n="${n}" class="${entry.rating >= n ? 'on' : ''}">★</button>`).join('')}</span>` : ''}
        </div>
      </div>
      <button class="remove" data-act="remove" aria-label="Remove">✕</button>
    </li>`).join('')
}

$('#roster-list').addEventListener('click', async e => {
  const li = e.target.closest('li')
  if (!li) return
  const id = li.dataset.id
  const item = rosterCache.find(i => i.spot.id === id)
  const act = e.target.closest('[data-act]')?.dataset.act
  if (!act) return openSheet(item.spot, item.entry)
  if (act === 'visited') await updateEntry(id, { visited: !item.entry.visited })
  if (act === 'rate') {
    const n = Number(e.target.dataset.n)
    const clearing = item.entry.rating === n
    await updateEntry(id, { rating: clearing ? null : n })
    if (!clearing) { renderRoster(); return vibePrompt(item, n) }
  }
  if (act === 'remove') {
    if (!confirmRemove(item.spot.name)) return
    await api(`roster?id=${encodeURIComponent(id)}`, { method: 'DELETE' })
    rosterCache = rosterCache.filter(i => i.spot.id !== id)
    toast('Removed. It goes back into the swipe line.')
  }
  renderRoster()
  if (map) drawMap()
})

// a second tap within 3s confirms (avoids blocking browser dialogs)
let pendingRemove = null
function confirmRemove(name) {
  if (pendingRemove === name) { pendingRemove = null; return true }
  pendingRemove = name
  toast('Tap ✕ again to remove')
  setTimeout(() => { if (pendingRemove === name) pendingRemove = null }, 3000)
  return false
}

async function updateEntry(id, patch) {
  try {
    const { entry } = await api('roster', { method: 'PATCH', body: JSON.stringify({ id, ...patch }) })
    const item = rosterCache.find(i => i.spot.id === id)
    if (item) item.entry = entry
  } catch (e) { toast(e.message) }
}

// ---------- map ----------
function showMap() {
  if (!window.L) return toast('Map could not load (offline?)')
  if (!map) {
    map = L.map('map', { zoomControl: false }).setView([50.11, 8.68], 13)
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19, attribution: '© OpenStreetMap',
    }).addTo(map)
    mapLayer = L.layerGroup().addTo(map)
    map.locate({ setView: false })
    map.on('locationfound', e => L.circleMarker(e.latlng, { radius: 6, color: '#4aa3ff', fillOpacity: 1 }).addTo(map))
  }
  setTimeout(() => map.invalidateSize(), 50)
  if (rosterCache.length) drawMap()
  loadRoster()
}

function drawMap() {
  mapLayer.clearLayers()
  const pts = []
  for (const { spot, entry } of rosterCache) {
    if (spot.lat == null) continue
    const m = L.circleMarker([spot.lat, spot.lng], {
      radius: 9, weight: 2, color: '#fff', fillOpacity: 1,
      fillColor: entry.visited ? '#3ddc84' : '#ff6b4a',
    }).addTo(mapLayer)
    m.bindPopup(`<b>${esc(spot.name)}</b><br>${esc(spot.type || '')}${spot.rating != null ? ` · ★ ${spot.rating.toFixed(1)}` : ''}
      ${entry.rating ? `<br>Our rating: ${'★'.repeat(entry.rating)}` : ''}
      ${spot.maps ? `<br><a href="${esc(spot.maps)}" target="_blank" rel="noopener">Open in Google Maps</a>` : ''}`)
    pts.push([spot.lat, spot.lng])
  }
  if (pts.length && !drawMap.fitted) { map.fitBounds(pts, { padding: [40, 40], maxZoom: 15 }); drawMap.fitted = true }
}

// ---------- boot ----------
function start() {
  $('#app').classList.remove('hidden')
  fillDeck()
  loadRoster()
}

if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {})
if (PASS) start(); else showLogin()
