// LevelGym: XP, levels, ranks, attributes, the daily quest and the penalty quest, plus the scores
// the Arena (PvP) compares. Pure and with no imports on purpose: this one file runs in the app
// (frontend/src/lib/leveling-core.js) and on the server (api/arena/leveling-core.js), and
// lib/leveling-parity.test.js fails the moment the two copies differ. Change both together.
//
// NOTHING IS STORED BUT THE SETTINGS. XP, level, streak and penalties are replayed from the
// profile's own workouts and activities every time, so two devices always agree, an edited
// workout re-scores itself, and the server can recompute anyone's numbers for the Arena from the
// state it already holds (nobody can send "I am level 80").
//
//   S.levelGym = { start: '2026-12-04', days: [1, 3, 5], _ts }
//
// `start` is the day the player switched LevelGym on: quests and penalties only count from then
// (old history still gives XP, so an imported log starts you at a fair level). `days` are the
// weekdays (0 = Sunday) with a daily quest; absent, the weekdays of the weekly plan, else Mon/Wed/Fri.
//
// THE DAILY QUEST, on a quest day: finish QUEST_SETS[rank] work sets, or run QUEST_KM[rank] km.
// Miss it and the next day opens a PENALTY QUEST (PENALTY_FACTOR × the quest). Until it is
// cleared, every XP point earned is lost (counted in xpLost); the day it is cleared, that day's XP
// counts again. A penalty does not stack: missing more days while one is open changes nothing.

export const LB_KG = 0.45359237
export const DEFAULT_BW_KG = 75
export const DEFAULT_DAYS = [1, 3, 5]
export const RANKS = ['E', 'D', 'C', 'B', 'A', 'S']
// The first level of each rank.
export const RANK_FLOOR = { E: 1, D: 5, C: 10, B: 20, A: 30, S: 45 }
export const QUEST_SETS = { E: 8, D: 10, C: 12, B: 15, A: 18, S: 20 }
export const QUEST_KM = { E: 2, D: 3, C: 4, B: 5, A: 6, S: 8 }
export const PENALTY_FACTOR = 1.5
export const XP = {
  setBase: 5, setRel: 4, setCap: 40, bodyweightRep: 2, timedPerSec: 1 / 6, timedCap: 30,
  cardioMin: 3, cardioKm: 15, cardioCap: 300, carryPerM: 1 / 20, carryCap: 40,
  workoutBonus: 50, workoutCap: 1500, pr: 100, prMax: 3,
  runKm: 30, runMin: 1, runMinNoKm: 4, walkKm: 12, walkMin: 1, rideKm: 8, rideMin: 1, swimMin: 5, sportMin: 2, activityCap: 600,
  dayCap: 2500, questBonus: 30, streakStep: 10, streakMax: 10,
}
export const ARENA_KINDS = ['volume', 'strength', 'frequency', 'xp', 'run']

const DAY_MS = 86400000
const ISO_RE = /^\d{4}-\d{2}-\d{2}$/
const num = v => { const n = Number(v); return Number.isFinite(n) ? n : 0 }
const isMap = v => !!v && typeof v === 'object' && !Array.isArray(v)
const p2 = n => String(n).padStart(2, '0')

/** A local calendar day (YYYY-MM-DD) of a Date or a millisecond time. */
export const isoOf = d => { const x = new Date(d); return `${x.getFullYear()}-${p2(x.getMonth() + 1)}-${p2(x.getDate())}` }
export const isIso = s => typeof s === 'string' && ISO_RE.test(s) && isoOf(new Date(s + 'T12:00:00')) === s
/** The day `n` days after `iso` (noon keeps it clear of daylight-saving jumps). */
export const addDays = (iso, n) => isoOf(new Date(iso + 'T12:00:00').getTime() + n * DAY_MS)
export const weekdayOf = iso => new Date(iso + 'T12:00:00').getDay()
export const daysBetween = (a, b) => Math.round((new Date(b + 'T12:00:00') - new Date(a + 'T12:00:00')) / DAY_MS)

const toKg = (S, w) => (S && S.unit === 'lb' ? w * LB_KG : w)

/** The local day a workout belongs to: its `d`, else the day it started. */
export function workoutDayOf(w) {
  if (isIso(w && w.d)) return w.d
  const t = num(w && w.start)
  return t > 0 ? isoOf(t) : null
}

/** Body weight in kg on `iso`: the last weigh-in on or before it, else the first one, else 75. */
export function bodyweightKgOn(S, iso) {
  const list = (Array.isArray(S && S.bodyweight) ? S.bodyweight : [])
    .map(e => {
      if (!isMap(e) || !isIso(e.d)) return null
      const ins = Array.isArray(e.ins) ? e.ins.filter(r => isMap(r) && num(r.w) > 0) : []
      const w = ins.length ? num(ins[0].w) : num(e.w)
      return w > 0 ? { d: e.d, kg: toKg(S, w) } : null
    })
    .filter(Boolean)
    .sort((a, b) => (a.d < b.d ? -1 : a.d > b.d ? 1 : 0))
  if (!list.length) return DEFAULT_BW_KG
  let best = list[0].kg
  for (const e of list) { if (e.d <= iso) best = e.kg; else break }
  return best
}

const isWarmup = s => isMap(s) && (s.phase === 'warmup' || ((s.phase == null || s.phase === '') && s.warmup === true))
// The done rows of one logged set: both sides of a per-side set, each with its drops.
function doneRows(s) {
  if (!isMap(s) || isWarmup(s)) return []
  const rows = isMap(s.sides) ? [s.sides.L, s.sides.R] : [s]
  const out = []
  for (const r of rows) {
    if (!isMap(r) || r.done !== true) continue
    out.push(r)
    if (Array.isArray(r.drops)) for (const d of r.drops) if (isMap(d) && num(d.r) > 0) out.push({ w: d.w, r: d.r, done: true })
  }
  return out
}

/** Epley's estimated one-rep max, in kg, of a row of 1–12 reps; 0 otherwise. */
export function e1rmKg(S, row) {
  const w = toKg(S, num(row && row.w)), r = num(row && row.r)
  if (!(w > 0) || !(r >= 1) || r > 12) return 0
  return r === 1 ? w : w * (1 + r / 30)
}

// What one done row is: lifting (reps), timed, cardio (minutes) or a carry (metres).
function rowKind(row) {
  if (num(row.min) > 0 || num(row.km) > 0) return 'cardio'
  if (num(row.r) > 0) return 'reps'
  if (num(row.sec) > 0) return 'timed'
  if (num(row.m) > 0) return 'carry'
  return null
}
const cardioKm = row => (num(row.km) > 0 ? num(row.km) : num(row.speed) > 0 && num(row.min) > 0 ? num(row.speed) * num(row.min) / 60 : 0)

/** The XP of one done row. */
export function rowXp(S, row, bwKg) {
  const kind = rowKind(row)
  if (kind === 'reps') {
    const w = toKg(S, num(row.w)), r = num(row.r)
    if (w > 0) return Math.min(XP.setCap, XP.setBase + (w * r / (bwKg || DEFAULT_BW_KG)) * XP.setRel)
    return Math.min(XP.setCap, XP.setBase + r * XP.bodyweightRep)
  }
  if (kind === 'timed') return Math.min(XP.timedCap, XP.setBase + num(row.sec) * XP.timedPerSec)
  if (kind === 'cardio') return Math.min(XP.cardioCap, num(row.min) * XP.cardioMin + cardioKm(row) * XP.cardioKm)
  if (kind === 'carry') return Math.min(XP.carryCap, XP.setBase + num(row.m) * XP.carryPerM)
  return 0
}

/* ---------- runs: best efforts, records, medals ---------- */
// The distances a run is measured over for records, like Strava's best efforts. A run counts for
// every distance it covers, by its fastest stretch of that length (from the GPS track, saved as
// `efforts` when the run is saved), not only by its whole length.
export const RUN_DISTANCES = [
  { key: '400m', m: 400 }, { key: '1k', m: 1000 }, { key: '1mi', m: 1609.34 }, { key: '5k', m: 5000 },
  { key: '10k', m: 10000 }, { key: 'half', m: 21097.5 }, { key: 'marathon', m: 42195 },
]
const RUN_KEYS = new Set(RUN_DISTANCES.map(x => x.key))

/**
 * The fastest time (seconds) over each distance in a track of [{ t (ms), m (metres so far) }],
 * the start of each stretch found between two points by straight-line interpolation.
 */
export function bestEfforts(points) {
  const pts = (Array.isArray(points) ? points : []).filter(p => p && Number.isFinite(p.t) && Number.isFinite(p.m))
  const out = {}
  if (pts.length < 2) return out
  for (const { key, m: D } of RUN_DISTANCES) {
    if (pts[pts.length - 1].m - pts[0].m < D) continue
    let best = Infinity, i = 0
    for (let j = 1; j < pts.length; j++) {
      const target = pts[j].m - D
      if (target < pts[0].m) continue
      while (i + 1 < j && pts[i + 1].m <= target) i++
      const a = pts[i], b = pts[i + 1]
      const span = b.m - a.m
      const tStart = span > 0 ? a.t + ((target - a.m) / span) * (b.t - a.t) : a.t
      const sec = (pts[j].t - tStart) / 1000
      if (sec > 0 && sec < best) best = sec
    }
    if (Number.isFinite(best)) out[key] = Math.round(best)
  }
  return out
}

/** One activity (S.activities) read back, or null for a removed or empty one. */
export function readActivity(a, id = '') {
  if (!isMap(a) || !isIso(a.d)) return null
  const min = Math.max(0, num(a.min)), km = Math.max(0, num(a.km))
  if (!(min > 0) && !(km > 0)) return null
  const efforts = {}
  if (isMap(a.efforts)) for (const k in a.efforts) if (RUN_KEYS.has(k) && num(a.efforts[k]) > 0) efforts[k] = num(a.efforts[k])
  return { id: String(id), d: a.d, sport: typeof a.sport === 'string' ? a.sport : 'other', min, km, sec: num(a.sec) > 0 ? num(a.sec) : min * 60, at: num(a.at) || 0, efforts }
}
export const activitiesOf = S => (isMap(S && S.activities) ? Object.entries(S.activities) : []).map(([id, a]) => readActivity(a, id)).filter(Boolean)

/**
 * The best efforts of one run (from readActivity): the ones saved from its GPS track, and for a
 * run with no track (typed in, or older), its whole time for a distance its length matches
 * (up to 5% over, scaled down to the exact distance).
 */
export function effortsOf(a) {
  if (!a || a.sport !== 'run') return {}
  const out = { ...(a.efforts || {}) }
  const metres = a.km * 1000
  if (a.sec > 0 && metres > 0) {
    for (const { key, m: D } of RUN_DISTANCES) {
      if (out[key] || metres < D || metres > D * 1.05) continue
      out[key] = Math.round(a.sec * (D / metres))
    }
  }
  return out
}

const byTime = (x, y) => (x.d < y.d ? -1 : x.d > y.d ? 1 : (x.at || 0) - (y.at || 0) || (x.id < y.id ? -1 : x.id > y.id ? 1 : 0))
export const runsOf = S => activitiesOf(S).filter(a => a.sport === 'run').sort(byTime)

/**
 * Medals and records of a profile's runs. Each run is ranked, for each distance, against the runs
 * before it (as Strava does it when the run is uploaded): 1 is a personal record, 2 and 3 the
 * second and third best so far.
 *   byId: { [activity id]: [{ key, sec, place }] }   records: { [key]: [{ id, d, sec }] } top 3
 */
export function runMedals(S) {
  const seen = {}, byId = {}
  for (const r of runsOf(S)) {
    const ef = effortsOf(r), medals = []
    for (const { key } of RUN_DISTANCES) {
      const sec = ef[key]
      if (!(sec > 0)) continue
      const prior = seen[key] || (seen[key] = [])
      const place = prior.filter(p => p.sec < sec).length + 1
      if (place <= 3) medals.push({ key, sec, place })
      prior.push({ id: r.id, d: r.d, sec })
    }
    if (medals.length) byId[r.id] = medals
  }
  const records = {}
  for (const key in seen) records[key] = seen[key].slice().sort((a, b) => a.sec - b.sec || (a.d < b.d ? -1 : 1)).slice(0, 3)
  return { byId, records }
}

/** The XP of one activity: a run pays most per km, other sport by the minute. */
export function activityXp(a) {
  let xp
  if (a.sport === 'run') xp = a.km > 0 ? a.km * XP.runKm + a.min * XP.runMin : a.min * XP.runMinNoKm
  else if (a.sport === 'walk') xp = a.km > 0 ? a.km * XP.walkKm + a.min * XP.walkMin : a.min * XP.sportMin
  else if (a.sport === 'ride') xp = a.km * XP.rideKm + a.min * XP.rideMin
  else if (a.sport === 'swim') xp = a.min * XP.swimMin
  else xp = a.min * XP.sportMin
  return Math.min(XP.activityCap, xp)
}

/** Total XP needed to go from level `l` to `l + 1`. */
export const xpToNext = l => Math.round(100 * Math.pow(l, 1.5))
/** The level, the XP into it and the XP the next one needs, for a total. */
export function levelOf(total) {
  let level = 1, left = Math.max(0, Math.floor(total))
  while (left >= xpToNext(level)) { left -= xpToNext(level); level++ }
  return { level, into: left, next: xpToNext(level) }
}
export function rankOf(level) {
  let r = 'E'
  for (const k of RANKS) if (level >= RANK_FLOOR[k]) r = k
  return r
}

/** The weekdays with a daily quest: the player's choice, else the weekly plan's, else Mon/Wed/Fri. */
export function questDays(S) {
  const own = isMap(S && S.levelGym) && Array.isArray(S.levelGym.days) ? S.levelGym.days.filter(d => Number.isInteger(d) && d >= 0 && d <= 6) : null
  if (own && own.length) return [...new Set(own)].sort()
  const week = isMap(S && S.week) ? S.week : {}
  const planned = [0, 1, 2, 3, 4, 5, 6].filter(d => [].concat(week[d] || []).length > 0)
  return planned.length ? planned : DEFAULT_DAYS
}
export const levelGymOn = S => isMap(S && S.levelGym) && isIso(S.levelGym.start)

export const questNeed = rank => ({ sets: QUEST_SETS[rank], km: QUEST_KM[rank] })
export const penaltyNeed = rank => ({ sets: Math.ceil(QUEST_SETS[rank] * PENALTY_FACTOR), km: Math.round(QUEST_KM[rank] * PENALTY_FACTOR * 10) / 10 })
const meets = (have, need) => have.sets >= need.sets || have.km >= need.km

// Everything logged, grouped by day: XP before caps and penalties, work sets, km run, PRs.
function dayLog(S) {
  const days = new Map()
  const at = d => { if (!days.has(d)) days.set(d, { workouts: [], activities: [] }); return days.get(d) }
  for (const w of Array.isArray(S && S.workouts) ? S.workouts : []) {
    if (!isMap(w) || !Array.isArray(w.entries)) continue
    const d = workoutDayOf(w)
    if (d) at(d).workouts.push(w)
  }
  for (const a of activitiesOf(S)) at(a.d).activities.push(a)
  for (const v of days.values()) v.activities.sort(byTime)
  return days
}

/**
 * The whole LevelGym picture of a profile on `today` (a local YYYY-MM-DD).
 * Returns { on, xp, xpLost, level, into, next, rank, stats, streak, bestStreak, penalty, quest,
 * xpByDay } where xpByDay holds the XP that counted on each day (the Arena's XP race reads it).
 */
export function computeLevel(S, today = isoOf(Date.now())) {
  const on = levelGymOn(S)
  const start = on ? S.levelGym.start : null
  const qDays = new Set(questDays(S))
  const log = dayLog(S)
  const logged = [...log.keys()].sort()
  const first = [logged[0], start].filter(Boolean).sort()[0] || today
  const best = {}            // exercise id -> best e1RM kg so far
  const runBest = {}         // distance key -> best seconds so far
  const xpByDay = {}
  const pts = { str: 0, end: 0, agi: 0, vit: 0 }
  let xp = 0, xpLost = 0, streak = 0, bestStreak = 0, penalty = null
  let todayHave = { sets: 0, km: 0 }

  for (let d = first, guard = 0; d <= today && guard < 20000; d = addDays(d, 1), guard++) {
    const rankNow = rankOf(levelOf(xp).level)
    const entry = log.get(d)
    let raw = 0
    const have = { sets: 0, km: 0 }
    if (entry) {
      const bw = bodyweightKgOn(S, d)
      for (const w of entry.workouts) {
        let wXp = 0, prs = 0, any = false
        for (const e of w.entries) {
          if (!isMap(e) || !Array.isArray(e.sets)) continue
          for (const s of e.sets) {
            for (const row of doneRows(s)) {
              const kind = rowKind(row)
              if (!kind) continue
              any = true
              wXp += rowXp(S, row, bw)
              if (kind === 'reps' || kind === 'timed' || kind === 'carry') have.sets++
              if (kind === 'reps') {
                const r = num(row.r)
                if (num(row.w) > 0 && r <= 6) pts.str += 1
                else if (num(row.w) > 0 && r <= 12) pts.str += 0.5
                if (r > 12) pts.end += 1
                const est = e1rmKg(S, row)
                const id = String(e.id || '')
                if (est > 0 && id) {
                  if (best[id] > 0 && est > best[id] + 0.01 && prs < XP.prMax) { prs++; wXp += XP.pr }
                  if (!(best[id] >= est)) best[id] = est
                }
              }
              if (kind === 'timed') pts.end += 1
              if (kind === 'cardio') { pts.end += num(row.min) / 10 }
            }
          }
        }
        if (any) wXp += XP.workoutBonus
        raw += Math.min(XP.workoutCap, wXp)
      }
      for (const a of entry.activities) {
        raw += activityXp(a)
        // A new running record (beating an earlier best, not the first time) pays like a lifting one.
        if (a.sport === 'run') {
          let prs = 0
          const ef = effortsOf(a)
          for (const k in ef) {
            if (runBest[k] > 0 && ef[k] < runBest[k] && prs < XP.prMax) { prs++; raw += XP.pr }
            if (!(runBest[k] <= ef[k])) runBest[k] = ef[k]
          }
        }
        if (a.sport === 'run') { have.km += a.km; pts.agi += a.km }
        else pts.end += a.min / 10
      }
      if (have.sets > 0 || entry.activities.length) pts.vit += 1
    }
    raw = Math.min(XP.dayCap, Math.round(raw))
    have.km = Math.round(have.km * 100) / 100

    // The penalty, then the quest. Only from the day LevelGym was switched on.
    let counted = raw
    if (on && d >= start) {
      if (penalty) {
        if (meets(have, penalty.need)) penalty = null
        else { xpLost += raw; counted = 0 }
      }
      if (d === today) todayHave = have
      else if (!penalty && qDays.has(weekdayOf(d))) {
        if (meets(have, questNeed(rankNow))) {
          streak++
          bestStreak = Math.max(bestStreak, streak)
          counted += XP.questBonus + XP.streakStep * Math.min(streak, XP.streakMax)
        } else {
          streak = 0
          penalty = { from: d, since: addDays(d, 1), need: penaltyNeed(rankNow) }
        }
      }
    }
    if (counted) xpByDay[d] = counted
    xp += counted
  }

  const lv = levelOf(xp)
  const rank = rankOf(lv.level)
  const isQuestDay = on && qDays.has(weekdayOf(today))
  const need = questNeed(rank)
  // Today's quest done also counts toward the streak shown, before the day closes.
  const doneToday = !!on && !penalty && isQuestDay && meets(todayHave, need)
  return {
    on, start, xp, xpLost, ...lv, rank,
    stats: {
      str: 10 + Math.floor(pts.str / 10), end: 10 + Math.floor(pts.end / 10),
      agi: 10 + Math.floor(pts.agi / 5), vit: 10 + Math.floor(pts.vit / 3),
    },
    streak: streak + (doneToday ? 1 : 0), bestStreak: Math.max(bestStreak, streak + (doneToday ? 1 : 0)),
    penalty: penalty ? { ...penalty, have: todayHave, done: false } : null,
    quest: { day: today, questDay: isQuestDay, need, have: todayHave, done: doneToday },
    days: [...qDays],
    xpByDay,
  }
}

/* ---------- the Arena ---------- */
// A challenge compares two profiles over a window of days, `from` to `to` inclusive. A workout
// that started before `notBefore` (the moment the challenge was accepted) does not count even if
// its day is inside the window, so nobody can win with sessions logged in advance.

const inWindow = (d, from, to) => !!d && d >= from && d <= to
const workoutCounts = (w, from, to, notBefore) => {
  const d = workoutDayOf(w)
  if (!inWindow(d, from, to)) return false
  const t = num(w && w.start)
  return !(notBefore > 0 && t > 0 && t < notBefore)
}

/**
 * The score of one profile for an Arena challenge.
 *   volume    — kg lifted (weight × reps of done work sets) divided by body weight: "× body weight"
 *   strength  — best estimated 1RM (kg) of `exId`
 *   frequency — days with a workout or an activity
 *   xp        — XP that counted in the window
 *   run       — km run (activities with sport 'run')
 */
export function arenaScore(S, ch, today = isoOf(Date.now())) {
  const { kind, from, to } = ch
  const notBefore = num(ch.notBefore)
  const last = to < today ? to : today
  const workouts = (Array.isArray(S && S.workouts) ? S.workouts : []).filter(w => isMap(w) && Array.isArray(w.entries) && workoutCounts(w, from, last, notBefore))
  const acts = activitiesOf(S).filter(a => inWindow(a.d, from, last) && !(notBefore > 0 && a.at > 0 && a.at < notBefore))
  const rows = (w, pick) => {
    for (const e of w.entries) {
      if (!isMap(e) || !Array.isArray(e.sets)) continue
      for (const s of e.sets) for (const row of doneRows(s)) pick(e, row)
    }
  }
  if (kind === 'volume') {
    let v = 0
    for (const w of workouts) {
      const bw = bodyweightKgOn(S, workoutDayOf(w))
      rows(w, (e, row) => { if (rowKind(row) === 'reps') v += toKg(S, num(row.w)) * num(row.r) / bw })
    }
    return Math.round(v * 100) / 100
  }
  if (kind === 'strength') {
    let b = 0
    for (const w of workouts) rows(w, (e, row) => { if (String(e.id) === String(ch.exId)) b = Math.max(b, e1rmKg(S, row)) })
    return Math.round(b * 10) / 10
  }
  if (kind === 'frequency') {
    const days = new Set()
    for (const w of workouts) { let any = false; rows(w, () => { any = true }); if (any) days.add(workoutDayOf(w)) }
    for (const a of acts) days.add(a.d)
    return days.size
  }
  if (kind === 'xp') {
    const by = computeLevel(S, last).xpByDay
    let n = 0
    for (const d in by) if (inWindow(d, from, last)) n += by[d]
    return n
  }
  if (kind === 'run') return Math.round(acts.filter(a => a.sport === 'run').reduce((n, a) => n + a.km, 0) * 100) / 100
  return 0
}

/** Arena rating after a duel (Elo, K = 32). `result` is 1 for a win, 0.5 a draw, 0 a loss. */
export function eloAfter(mine, theirs, result, k = 32) {
  const expected = 1 / (1 + Math.pow(10, (theirs - mine) / 400))
  return Math.round(mine + k * (result - expected))
}
export const ARENA_START_RATING = 1000
