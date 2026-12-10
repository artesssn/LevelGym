import { describe, it, expect } from 'vitest'
import { metres, accept, paceOf, fmtPace, fmtClock, simplify, encode, decode, splits, runActivity, kmMarkers, stretches, MAX_ACCURACY } from './run-track.js'

const p = (lat, lng, t = 0, acc = 5) => ({ lat, lng, t, acc })

describe('run tracker', () => {
  it('measures distance', () => {
    expect(metres(p(0, 0), p(0, 0.001))).toBeCloseTo(111.2, 0)
    expect(metres(p(-23.55, -46.63), p(-23.55, -46.63))).toBe(0)
  })
  it('keeps good fixes, drops vague ones, jitter and jumps', () => {
    expect(accept(null, p(0, 0))).toEqual({ keep: true, step: 0, gap: false })
    expect(accept(null, p(0, 0, 0, MAX_ACCURACY + 1)).keep).toBe(false)
    expect(accept(p(0, 0, 0), p(0, 0.00001, 1000)).keep).toBe(false)            // ~1 m
    const ok = accept(p(0, 0, 0), p(0, 0.0001, 5000))                            // ~11 m in 5 s
    expect(ok.keep).toBe(true)
    expect(ok.step).toBeCloseTo(11.1, 0)
    expect(accept(p(0, 0, 0), p(0, 0.01, 1000)).keep).toBe(false)               // 1.1 km in 1 s
  })
  it('formats pace and time', () => {
    expect(fmtPace(paceOf(1650, 5000))).toBe('5:30')
    expect(fmtPace(0)).toBe('–:––')
    expect(fmtClock(65)).toBe('1:05')
    expect(fmtClock(3725)).toBe('1:02:05')
  })
  it('round-trips a route through the polyline', () => {
    const pts = [p(-23.55012, -46.63331), p(-23.55102, -46.63401), p(-23.55211, -46.63298)]
    const back = decode(encode(pts))
    expect(back.length).toBe(3)
    back.forEach((q, i) => { expect(q.lat).toBeCloseTo(pts[i].lat, 5); expect(q.lng).toBeCloseTo(pts[i].lng, 5) })
    expect(encode([{ lat: 38.5, lng: -120.2 }, { lat: 40.7, lng: -120.95 }, { lat: 43.252, lng: -126.453 }])).toBe('_p~iF~ps|U_ulLnnqC_mqNvxq`@')
    expect(decode(null)).toEqual([])
  })
  it('simplifies a straight line to its ends', () => {
    const line = Array.from({ length: 50 }, (_, i) => p(0, i * 0.0001))
    expect(simplify(line).length).toBe(2)
    const corner = [p(0, 0), p(0, 0.001), p(0.001, 0.001)]
    expect(simplify(corner).length).toBe(3)
  })
  it('splits per km', () => {
    const pts = [{ t: 0, m: 0 }, { t: 300e3, m: 1000 }, { t: 610e3, m: 2000 }, { t: 700e3, m: 2300 }]
    expect(splits(pts)).toEqual([{ km: 1, sec: 300 }, { km: 2, sec: 310 }])
  })
  it('makes the activity a run that counts', () => {
    const a = runActivity({ points: [p(0, 0), p(0, 0.01)], metres: 5123, movingSec: 1650, startedAt: 1, day: '2026-12-04' })
    expect(a).toMatchObject({ d: '2026-12-04', sport: 'run', min: 28, km: 5.12, sec: 1650, at: 1 })
    expect(decode(a.route).length).toBe(2)
  })
})

describe('km markers', () => {
  it('puts one on each whole km along the route', () => {
    // 0.009° of latitude ≈ 1000.8 m: a 2.5 km line due north
    const pts = [{ lat: 0, lng: 0 }, { lat: 0.0225, lng: 0 }]
    const k = kmMarkers(pts)
    expect(k.map(x => x.km)).toEqual([1, 2])
    expect(k[0].lat).toBeCloseTo(0.009, 3)
    expect(kmMarkers([{ lat: 0, lng: 0 }])).toEqual([])
  })
})

describe('GPS gaps (screen off)', () => {
  const p = (lat, lng, t) => ({ lat, lng, t, acc: 5 })
  it('a fix after a long silence starts a new stretch, counted as a straight line when plausible', () => {
    const r = accept(p(0, 0, 0), p(0, 0.01, 300e3))           // 1.1 km in 5 minutes
    expect(r.keep).toBe(true)
    expect(r.gap).toBe(true)
    expect(r.step).toBeCloseTo(1112, -1)
    const far = accept(p(0, 0, 0), p(0, 0.2, 30e3))            // 22 km in 30 s: kept as a gap, not counted
    expect(far).toMatchObject({ keep: true, gap: true, step: 0 })
  })
  it('the speed limit follows the activity', () => {
    expect(accept(p(0, 0, 0), p(0, 0.0002, 1000), 25).keep).toBe(true)   // 22 m/s on a bike
    expect(accept(p(0, 0, 0), p(0, 0.0002, 1000), 12).keep).toBe(false)  // not running
  })
  it('stretches round-trip through the stored route', () => {
    const pts = [p(0, 0), p(0, 0.001), { ...p(0, 0.01), gap: true }, p(0, 0.011)]
    const s = encode(pts)
    expect(s.split(' ').length).toBe(2)
    const back = decode(s)
    expect(back.map(x => !!x.gap)).toEqual([false, false, true, false])
    expect(stretches(back).length).toBe(2)
    expect(decode(encode([p(0, 0), p(0, 0.001)])).some(x => x.gap)).toBe(false)
  })
  it('a run with a gap keeps it when saved; a treadmill run has no route', () => {
    const pts = [p(0, 0, 0), p(0, 0.001, 30e3), { ...p(0, 0.01, 400e3), gap: true }, p(0, 0.011, 430e3)]
    const a = runActivity({ points: pts, metres: 1300, movingSec: 430, startedAt: 1, day: '2026-12-10' })
    expect(decode(a.route).filter(x => x.gap).length).toBe(1)
    const t = runActivity({ points: [], metres: 5000, movingSec: 1650, startedAt: 1, day: '2026-12-10', indoor: true, title: 'Esteira' })
    expect(t).toMatchObject({ sport: 'run', indoor: true, km: 5, sec: 1650 })
    expect(t.route).toBeUndefined()
  })
})
