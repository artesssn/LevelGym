// The LevelGym Arena on the server (api/arena): read the overview, send a challenge, answer one.
import { api } from './api.js'

const send = (path, body) => api(path, { method: 'POST', body: JSON.stringify(body || {}) })

export const arenaOverview = () => api('/api/arena')
export const arenaChallenge = body => send('/api/arena/challenge', body)
export const arenaRespond = (id, action) => send('/api/arena/respond', { id, action })

/** The exercises a profile has logged, most used first, for the strength challenge. */
export function loggedExercises(S, max = 40) {
  const n = new Map()
  for (const w of (Array.isArray(S?.workouts) ? S.workouts : []).slice(-300)) {
    for (const e of Array.isArray(w?.entries) ? w.entries : []) {
      if (!e?.id || !Array.isArray(e.sets) || !e.sets.some(s => s?.done && Number(s.w) > 0 && Number(s.r) > 0)) continue
      n.set(e.id, (n.get(e.id) || 0) + 1)
    }
  }
  return [...n.entries()].sort((a, b) => b[1] - a[1]).slice(0, max).map(([id]) => id)
}

// The social side (api/arena/social.js): people, profiles, following, the feed.
export const socialPeople = (q = '') => api('/api/social/people' + (q ? '?q=' + encodeURIComponent(q) : ''))
export const socialProfile = id => api('/api/social/profile?id=' + encodeURIComponent(id))
export const socialFollow = (id, follow = true) => send('/api/social/follow', { id, follow })
export const socialFeed = () => api('/api/social/feed')
