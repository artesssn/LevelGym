// LevelGym: running achievements, read from the runs the profile already has (lib/leveling-core.js
// runsOf). Nothing is stored: an achievement is done the moment the runs say so, with the day it
// first was.
import { runsOf } from './leveling-core.js'

// kind: 'run' (one run of at least `km`), 'count' (number of runs), 'total' (km in all), 'month' (km in one calendar month)
export const ACHIEVEMENTS = [
  { id: 'first-run', kind: 'count', need: 1, icon: '👟', title: 'First run', desc: 'Save your first run.' },
  { id: 'first-5k', kind: 'run', need: 5, icon: '🏃', title: 'First 5 km', desc: 'Run 5 km in one go.' },
  { id: 'first-10k', kind: 'run', need: 10, icon: '🔥', title: 'First 10 km', desc: 'Run 10 km in one go.' },
  { id: 'first-half', kind: 'run', need: 21.0975, icon: '🏅', title: 'Half marathon', desc: 'Run 21.1 km in one go.' },
  { id: 'first-marathon', kind: 'run', need: 42.195, icon: '👑', title: 'Marathon', desc: 'Run 42.2 km in one go.' },
  { id: 'runs-10', kind: 'count', need: 10, icon: '🔟', title: '10 runs', desc: 'Save 10 runs.' },
  { id: 'runs-50', kind: 'count', need: 50, icon: '💪', title: '50 runs', desc: 'Save 50 runs.' },
  { id: 'month-50', kind: 'month', need: 50, icon: '📅', title: '50 km in a month', desc: 'Run 50 km in one calendar month.' },
  { id: 'month-100', kind: 'month', need: 100, icon: '🚀', title: '100 km in a month', desc: 'Run 100 km in one calendar month.' },
  { id: 'total-100', kind: 'total', need: 100, icon: '🌎', title: '100 km in all', desc: 'Run 100 km in total.' },
  { id: 'total-500', kind: 'total', need: 500, icon: '🛰️', title: '500 km in all', desc: 'Run 500 km in total.' },
]

/** Every achievement with done (and the day it was earned) or how far along it is. */
export function runAchievements(S) {
  const runs = runsOf(S)
  let total = 0, longest = 0
  const months = {}
  const firstAt = {}
  runs.forEach((r, i) => {
    total += r.km
    longest = Math.max(longest, r.km)
    const mk = r.d.slice(0, 7)
    months[mk] = (months[mk] || 0) + r.km
    for (const a of ACHIEVEMENTS) {
      if (firstAt[a.id]) continue
      const ok = a.kind === 'count' ? i + 1 >= a.need : a.kind === 'run' ? r.km >= a.need - 1e-9 : a.kind === 'total' ? total >= a.need - 1e-9 : months[mk] >= a.need - 1e-9
      if (ok) firstAt[a.id] = r.d
    }
  })
  const bestMonth = Math.max(0, ...Object.values(months))
  const have = a => (a.kind === 'count' ? runs.length : a.kind === 'run' ? longest : a.kind === 'total' ? total : bestMonth)
  return ACHIEVEMENTS.map(a => ({ ...a, done: !!firstAt[a.id], day: firstAt[a.id] || null, have: Math.round(Math.min(have(a), a.need) * 10) / 10 }))
}
