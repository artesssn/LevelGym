// LevelGym runs: the pure side of the GPS tracker (views/Run.jsx). Distances by haversine, a
// filter that keeps bad fixes out of the distance, pace, and the route stored as an encoded
// polyline (Google's format, 5 decimals: about a metre) so a 10 km run is a few kB in S.activities.

const R = 6371008.8
const rad = d => (d * Math.PI) / 180

/** Metres between two { lat, lng }. */
export function metres(a, b) {
  const dLat = rad(b.lat - a.lat), dLng = rad(b.lng - a.lng)
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)))
}

export const MAX_ACCURACY = 35     // m: a fix less sure than this is ignored
export const MIN_STEP = 3          // m: closer than this to the last point is jitter while standing
export const MAX_SPEED = 12        // m/s (43 km/h): faster than any runner, so a jump
export const GAP_SEC = 20          // s with no fix: the GPS stopped (screen off, tunnel), what follows is a new stretch
// The fastest plausible speed (m/s) per kind of activity; anything faster between two fixes is a jump.
export const MAX_SPEED_BY = { run: MAX_SPEED, walk: 7, ride: 25 }

/**
 * Whether a new fix joins the track, given the last kept point.
 * fix = { lat, lng, acc, t } (t in ms). Returns { keep, step, gap } with step the metres it adds.
 * After GAP_SEC or more with no fix (the phone stopped the GPS when the screen went off), the fix
 * starts a new stretch (gap: true): the straight line to it is counted, as the least you covered,
 * but drawn as a gap, not as a road you ran.
 */
export function accept(last, fix, maxSpeed = MAX_SPEED) {
  if (!fix || !Number.isFinite(fix.lat) || !Number.isFinite(fix.lng)) return { keep: false, step: 0, gap: false }
  if (fix.acc > MAX_ACCURACY) return { keep: false, step: 0, gap: false }
  if (!last) return { keep: true, step: 0, gap: false }
  const step = metres(last, fix)
  const dt = (fix.t - last.t) / 1000
  if (dt >= GAP_SEC) return { keep: true, step: step / dt <= maxSpeed ? step : 0, gap: true }
  if (step < MIN_STEP) return { keep: false, step: 0, gap: false }
  if (dt > 0 && step / dt > maxSpeed) return { keep: false, step: 0, gap: false }
  return { keep: true, step, gap: false }
}

/** A track cut into its stretches: a point with gap: true starts a new one. */
export function stretches(points) {
  const out = []
  for (const p of points) {
    if (!out.length || p.gap) out.push([])
    out[out.length - 1].push(p)
  }
  return out
}

/** Seconds per km, or 0. */
export const paceOf = (sec, m) => (m >= 10 ? sec / (m / 1000) : 0)
/** "5:32" from seconds per km; "–:––" with none. */
export function fmtPace(secPerKm) {
  if (!(secPerKm > 0) || secPerKm > 3600) return '–:––'
  const s = Math.round(secPerKm)
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}
/** "1:02:05" or "32:05". */
export function fmtClock(sec) {
  const s = Math.max(0, Math.floor(sec)), h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}` : `${m}:${String(r).padStart(2, '0')}`
}

/** Fewer points, same shape: drops points closer than `tol` metres to the line (Douglas–Peucker). */
export function simplify(points, tol = 4) {
  if (points.length < 3) return points.slice()
  const keep = new Uint8Array(points.length)
  keep[0] = keep[points.length - 1] = 1
  const stack = [[0, points.length - 1]]
  // Distance from p to the segment a–b, flat-earth over a few hundred metres is plenty.
  const off = (p, a, b) => {
    const k = Math.cos(rad(a.lat)) * 111320, y = 110540
    const ax = a.lng * k, ay = a.lat * y, bx = b.lng * k, by = b.lat * y, px = p.lng * k, py = p.lat * y
    const dx = bx - ax, dy = by - ay, len = dx * dx + dy * dy
    const u = len ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len)) : 0
    return Math.hypot(px - (ax + u * dx), py - (ay + u * dy))
  }
  while (stack.length) {
    const [i, j] = stack.pop()
    let far = -1, idx = -1
    for (let k = i + 1; k < j; k++) { const d = off(points[k], points[i], points[j]); if (d > far) { far = d; idx = k } }
    if (far > tol) { keep[idx] = 1; stack.push([i, idx], [idx, j]) }
  }
  return points.filter((_, i) => keep[i])
}

function encNum(v) {
  let n = v < 0 ? ~(v << 1) : v << 1, out = ''
  while (n >= 0x20) { out += String.fromCharCode((0x20 | (n & 0x1f)) + 63); n >>= 5 }
  return out + String.fromCharCode(n + 63)
}
/** Encoded polyline of [{ lat, lng }]; a track with gaps becomes one polyline per stretch, joined by spaces. */
export function encode(points) {
  if (points.some((p, i) => i > 0 && p.gap)) return stretches(points).map(encodeOne).join(' ')
  return encodeOne(points)
}
function encodeOne(points) {
  let lat = 0, lng = 0, out = ''
  for (const p of points) {
    const a = Math.round(p.lat * 1e5), b = Math.round(p.lng * 1e5)
    out += encNum(a - lat) + encNum(b - lng)
    lat = a; lng = b
  }
  return out
}
/** [{ lat, lng }] from an encoded polyline (stretches joined by spaces: gap: true on each new one); [] for anything unreadable. */
export function decode(str) {
  if (typeof str !== 'string') return []
  if (str.includes(' ')) return str.split(' ').filter(Boolean).flatMap((part, i) => decodeOne(part).map((p, j) => (i > 0 && j === 0 ? { ...p, gap: true } : p)))
  return decodeOne(str)
}
function decodeOne(str) {
  const out = []
  let i = 0, lat = 0, lng = 0
  const next = () => {
    let shift = 0, res = 0, b
    do { if (i >= str.length) return null; b = str.charCodeAt(i++) - 63; res |= (b & 0x1f) << shift; shift += 5 } while (b >= 0x20)
    return res & 1 ? ~(res >> 1) : res >> 1
  }
  while (i < str.length) {
    const a = next(), b = next()
    if (a === null || b === null) break
    lat += a; lng += b
    out.push({ lat: lat / 1e5, lng: lng / 1e5 })
  }
  return out
}

/** Splits for each whole km: [{ km, sec }] from points that carry t (ms) and the distance so far (m). */
export function splits(points) {
  const out = []
  let next = 1000, lastT = points[0]?.t || 0
  for (const p of points) {
    while (p.m >= next) { out.push({ km: next / 1000, sec: Math.round((p.t - lastT) / 1000) }); lastT = p.t; next += 1000 }
  }
  return out
}

/** The S.activities entry a finished run becomes. */
export function runActivity({ points, metres: m, movingSec, startedAt, day, title, efforts, sport = 'run', indoor = false }) {
  // Each stretch simplified on its own, so a gap never gets smoothed into a road.
  const simple = stretches(points).flatMap(part => simplify(part, 4).map((p, i) => (i === 0 && part[0].gap ? { ...p, gap: true } : p)))
  const route = points.length > 1 ? encode(simple.slice(0, 4000)) : ''
  return {
    d: day, sport, ...(indoor ? { indoor: true } : {}), min: Math.max(1, Math.round(movingSec / 60)), km: Math.round((m / 1000) * 100) / 100,
    at: startedAt, src: 'manual', title: title || '', sec: Math.round(movingSec), ...(route ? { route } : {}),
    ...(efforts && Object.keys(efforts).length ? { efforts } : {}),
  }
}

/** Where each whole km falls along a route of [{ lat, lng }]: [{ km, lat, lng }], for the map. */
export function kmMarkers(points, max = 60) {
  const out = []
  let done = 0, next = 1000
  for (let i = 1; i < points.length && out.length < max; i++) {
    const a = points[i - 1], b = points[i]
    const step = metres(a, b)
    while (step > 0 && done + step >= next && out.length < max) {
      const f = (next - done) / step
      out.push({ km: next / 1000, lat: a.lat + (b.lat - a.lat) * f, lng: a.lng + (b.lng - a.lng) * f })
      next += 1000
    }
    done += step
  }
  return out
}
