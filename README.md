# Foody FFM

A phone web app (PWA) for swiping through every food & drink spot in Frankfurt, Tinder-style.
Swipe right → shared roster. Swipe left → back in line (comes back after you've seen everything else).

## How it works

- **Static app** in `public/` (vanilla JS, no build step). Map uses Leaflet + OpenStreetMap.
- **API** in `netlify/functions/api.mjs` → `lib/api.mjs`: deck, swipes, roster, photo proxy. Guarded by a shared passphrase (`APP_PASSPHRASE`).
- **Data** lives in Netlify Blobs (store `foody`): `spots`, `state` (left swipes + roster), `sync`, photo URL cache.
- **Collector** (`lib/sync.mjs`) walks a grid over Frankfurt (incl. Sachsenhausen, Niederrad, Höchst) for 5 queries
  (restaurant, cafe, bar, bakery, imbiss/street food). For each tile it first runs a **free** IDs-only Text Search
  to count places; dense tiles (60 = Google's max) are split into 4. Then one billable Text Search
  (Enterprise + Atmosphere) per 20 places fetches rating, review count, photos, 5 reviews and the review summary.
  Non-Frankfurt addresses and closed places are dropped.
- `sync-cron` (every 30 min) starts the background `sync-run` while work is left; spots refresh every ~30 days.

## Staying free (Google Maps Platform free caps per month)

| What | Free / month | Our guard |
|---|---|---|
| Text Search IDs only | unlimited | — |
| Text Search Enterprise + Atmosphere | 1,000 requests | `PLACES_MONTHLY_BUDGET` (default 850) |
| Place Details Photos | 1,000 | `PHOTO_BUDGET` (default 950), resolved photo URLs cached 25 days |

Set daily quota caps in Google Cloud as the hard backstop.

## Newness tag

Google exposes no opening date. We estimate from the oldest of the (max 5) reviews returned plus the total
review count (`estimateNewness` in `lib/places.mjs`). Spots that appear in a later monthly sync get "Just appeared".

## Env vars (Netlify, Functions scope)

- `GOOGLE_PLACES_KEY` – Places API (New) key. Server-side only.
- `APP_PASSPHRASE` – shared passphrase for the app.
- `SYNC_TOKEN` – random string; protects the background sync endpoint.
- optional `PLACES_MONTHLY_BUDGET`, `PHOTO_BUDGET`.

## Dev

```
npm install
npm test
```
