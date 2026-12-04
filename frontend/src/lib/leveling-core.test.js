import { describe, it, expect } from 'vitest'
import {
  computeLevel, levelOf, rankOf, xpToNext, rowXp, activityXp, arenaScore, eloAfter, questDays, addDays,
  questNeed, penaltyNeed, bodyweightKgOn, e1rmKg, XP,
} from './leveling-core.js'

const set = (w, r, extra = {}) => ({ w, r, done: true, ...extra })
const workout = (d, sets, id = 'bench', extra = {}) => ({ d, start: new Date(d + 'T10:00:00').getTime(), entries: [{ id, sets }], ...extra })
const many = (n, w = 60, r = 10) => Array.from({ length: n }, () => set(w, r))
const base = extra => ({ unit: 'kg', workouts: [], bodyweight: [{ d: '2026-01-01', w: 80 }], activities: {}, week: {}, ...extra })

describe('levels and ranks', () => {
  it('starts at level 1, rank E', () => {
    const L = computeLevel(base(), '2026-12-04')
    expect(L.level).toBe(1)
    expect(L.rank).toBe('E')
    expect(L.xp).toBe(0)
  })
  it('walks the curve', () => {
    expect(levelOf(0).level).toBe(1)
    expect(levelOf(xpToNext(1)).level).toBe(2)
    expect(levelOf(xpToNext(1) - 1)).toEqual({ level: 1, into: 99, next: 100 })
  })
  it('maps levels to ranks', () => {
    expect([1, 5, 10, 20, 30, 45, 99].map(rankOf)).toEqual(['E', 'D', 'C', 'B', 'A', 'S', 'S'])
    expect(rankOf(4)).toBe('E')
  })
})

describe('XP', () => {
  it('pays a lifting set by load relative to body weight, capped', () => {
    expect(rowXp({ unit: 'kg' }, set(80, 5), 80)).toBeCloseTo(XP.setBase + 5 * XP.setRel)
    expect(rowXp({ unit: 'kg' }, set(300, 10), 80)).toBe(XP.setCap)
  })
  it('converts pounds', () => {
    expect(rowXp({ unit: 'lb' }, set(176.37, 5), 80)).toBeCloseTo(rowXp({ unit: 'kg' }, set(80, 5), 80), 1)
  })
  it('skips warm-ups and undone sets', () => {
    const S = base({ workouts: [workout('2026-12-01', [set(60, 10, { phase: 'warmup' }), { w: 60, r: 10, done: false }])] })
    expect(computeLevel(S, '2026-12-04').xp).toBe(0)
  })
  it('gives a bonus per workout and per PR, not for the first time', () => {
    const S = base({ workouts: [workout('2026-12-01', [set(60, 5)]), workout('2026-12-02', [set(70, 5)])] })
    const L = computeLevel(S, '2026-12-04')
    const a = Math.round(rowXp(S, set(60, 5), 80)) , b = rowXp(S, set(70, 5), 80)
    expect(L.xpByDay['2026-12-01']).toBe(Math.round(rowXp(S, set(60, 5), 80) + XP.workoutBonus))
    expect(L.xpByDay['2026-12-02']).toBe(Math.round(b + XP.workoutBonus + XP.pr))
    expect(a).toBeGreaterThan(0)
  })
  it('pays a run per km', () => {
    expect(activityXp({ sport: 'run', km: 5, min: 30 })).toBe(5 * XP.runKm + 30 * XP.runMin)
    expect(activityXp({ sport: 'run', km: 0, min: 30 })).toBe(30 * XP.runMinNoKm)
  })
  it('caps one day', () => {
    const S = base({ workouts: Array.from({ length: 5 }, () => workout('2026-12-01', many(60, 200, 10))) })
    expect(computeLevel(S, '2026-12-04').xpByDay['2026-12-01']).toBe(XP.dayCap)
  })
  it('ignores removed activities', () => {
    const S = base({ activities: { a: { _ts: 1 }, b: { d: '2026-12-01', sport: 'run', km: 3, min: 18 } } })
    expect(computeLevel(S, '2026-12-04').xp).toBe(3 * XP.runKm + 18 * XP.runMin)
  })
})

describe('daily quest and penalty quest', () => {
  // 2026-11-30 is a Monday. Quest days Mon/Wed/Fri.
  const on = extra => base({ levelGym: { start: '2026-11-30', days: [1, 3, 5] }, ...extra })

  it('uses the weekly plan when no days are chosen', () => {
    expect(questDays({ week: { 2: ['r1'], 4: ['r2'] } })).toEqual([2, 4])
    expect(questDays({})).toEqual([1, 3, 5])
  })
  it('a quest done grows the streak and pays a bonus', () => {
    const S = on({ workouts: [workout('2026-11-30', many(8))] })
    const L = computeLevel(S, '2026-12-01')
    expect(L.streak).toBe(1)
    expect(L.penalty).toBe(null)
    const plain = computeLevel({ ...S, levelGym: undefined }, '2026-12-01')
    expect(L.xp - plain.xp).toBe(XP.questBonus + XP.streakStep)
  })
  it('a run of the quest distance also counts', () => {
    const S = on({ activities: { r: { d: '2026-11-30', sport: 'run', km: 2, min: 13 } } })
    expect(computeLevel(S, '2026-12-01').penalty).toBe(null)
  })
  it('a missed quest opens a penalty that eats XP until it is cleared', () => {
    const S = on({ workouts: [workout('2026-12-01', many(5))] })   // Monday missed, Tuesday 5 sets
    const L = computeLevel(S, '2026-12-01')
    expect(L.penalty).toMatchObject({ from: '2026-11-30', since: '2026-12-01', need: penaltyNeed('E') })
    expect(L.xp).toBe(0)
    expect(L.xpLost).toBeGreaterThan(0)
    expect(L.streak).toBe(0)
  })
  it('clearing the penalty gives that day its XP back, and no stacking meanwhile', () => {
    const S = on({ workouts: [workout('2026-12-03', many(penaltyNeed('E').sets))] })  // Mon, Wed missed; Thu cleared
    const L = computeLevel(S, '2026-12-04')
    expect(L.penalty).toBe(null)
    expect(L.xpByDay['2026-12-03']).toBeGreaterThan(0)
  })
  it('history before the start day gives XP but no penalties', () => {
    const S = on({ workouts: [workout('2026-10-01', many(3))] })
    const L = computeLevel(S, '2026-11-30')
    expect(L.xp).toBeGreaterThan(0)
    expect(L.penalty).toBe(null)
  })
  it('today is never judged before it ends', () => {
    const L = computeLevel(on(), '2026-11-30')
    expect(L.penalty).toBe(null)
    expect(L.quest).toMatchObject({ questDay: true, need: questNeed('E'), done: false })
  })
})

describe('the Arena', () => {
  const ch = (kind, extra = {}) => ({ kind, from: '2026-12-01', to: '2026-12-07', ...extra })
  const S = base({
    workouts: [
      workout('2026-11-30', [set(100, 5)]),
      workout('2026-12-02', [set(80, 10), set(80, 8)]),
      workout('2026-12-03', [set(100, 3)], 'squat'),
    ],
    activities: { r1: { d: '2026-12-02', sport: 'run', km: 5.5, min: 30 }, r2: { d: '2026-12-05', sport: 'run', km: 3, min: 20 } },
  })
  it('volume is relative to body weight', () => {
    expect(arenaScore(S, ch('volume'), '2026-12-07')).toBeCloseTo((800 + 640 + 300) / 80, 2)
  })
  it('strength is the best e1RM of the chosen exercise in the window', () => {
    expect(arenaScore(S, ch('strength', { exId: 'bench' }), '2026-12-07')).toBeCloseTo(e1rmKg(S, set(80, 10)), 1)
  })
  it('frequency counts days with a workout or an activity', () => {
    expect(arenaScore(S, ch('frequency'), '2026-12-07')).toBe(3)
  })
  it('run counts km', () => {
    expect(arenaScore(S, ch('run'), '2026-12-07')).toBe(8.5)
  })
  it('xp sums the counted XP of the window', () => {
    const by = computeLevel(S, '2026-12-07').xpByDay
    const want = Object.entries(by).filter(([d]) => d >= '2026-12-01').reduce((n, [, v]) => n + v, 0)
    expect(arenaScore(S, ch('xp'), '2026-12-07')).toBe(want)
  })
  it('a workout started before the challenge was accepted does not count', () => {
    const notBefore = new Date('2026-12-02T12:00:00').getTime()
    expect(arenaScore(S, ch('strength', { exId: 'bench', notBefore }), '2026-12-07')).toBe(0)
    expect(arenaScore(S, ch('strength', { exId: 'squat', notBefore }), '2026-12-07')).toBe(110)
  })
  it('only counts days up to today', () => {
    expect(arenaScore(S, ch('run'), '2026-12-03')).toBe(5.5)
  })
  it('elo moves winners up and losers down by the same amount', () => {
    const w = eloAfter(1000, 1000, 1), l = eloAfter(1000, 1000, 0)
    expect(w).toBe(1016)
    expect(l).toBe(984)
  })
})

describe('helpers', () => {
  it('reads body weight on a day', () => {
    const S = { unit: 'kg', bodyweight: [{ d: '2026-01-01', w: 80 }, { d: '2026-06-01', w: 76 }] }
    expect(bodyweightKgOn(S, '2026-03-01')).toBe(80)
    expect(bodyweightKgOn(S, '2026-07-01')).toBe(76)
    expect(bodyweightKgOn({}, '2026-07-01')).toBe(75)
  })
  it('adds days across months', () => {
    expect(addDays('2026-11-30', 2)).toBe('2026-12-02')
  })
})
