import { describe, it, expect } from 'vitest'
import { runAchievements } from './run-records.js'

const run = (d, km) => ({ d, sport: 'run', km, min: Math.round(km * 6), at: new Date(d + 'T07:00:00').getTime() })
const S = acts => ({ activities: Object.fromEntries(acts.map((a, i) => ['r' + i, a])) })
const get = (list, id) => list.find(a => a.id === id)

describe('running achievements', () => {
  it('nothing yet with no runs', () => {
    const l = runAchievements(S([]))
    expect(l.every(a => !a.done)).toBe(true)
    expect(get(l, 'first-5k').have).toBe(0)
  })
  it('earned on the day the runs first allow it', () => {
    const l = runAchievements(S([run('2026-10-01', 3), run('2026-10-10', 5.2), run('2026-11-02', 10.1), run('2026-11-20', 42.3)]))
    expect(get(l, 'first-run')).toMatchObject({ done: true, day: '2026-10-01' })
    expect(get(l, 'first-5k')).toMatchObject({ done: true, day: '2026-10-10' })
    expect(get(l, 'first-10k').day).toBe('2026-11-02')
    expect(get(l, 'first-marathon').day).toBe('2026-11-20')
    expect(get(l, 'month-50')).toMatchObject({ done: true, day: '2026-11-20' })
    expect(get(l, 'total-100')).toMatchObject({ done: false, have: 60.6 })
    expect(get(l, 'runs-10')).toMatchObject({ done: false, have: 4 })
  })
  it('rides and removed entries do not count', () => {
    const l = runAchievements({ activities: { a: { d: '2026-10-01', sport: 'ride', km: 50, min: 90 }, b: { _ts: 1 } } })
    expect(get(l, 'first-run').done).toBe(false)
  })
})
