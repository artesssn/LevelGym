/* LevelGym social: follow people, see their profile and a feed of what the people you follow
 * trained and ran. Like the Arena, only profiles that switched LevelGym on take part, and every
 * number is read from the state the server already holds.
 *
 *   DATA/social.json = { follows: { [uid]: [uid, …] } }
 *
 * Friends are people who follow each other. */
import fs from 'node:fs';
import path from 'node:path';
import { computeLevel, levelGymOn, workoutDayOf, isoOf, runMedals } from './leveling-core.js';

export const FOLLOW_MAX = 1000;
const FEED_DAYS = 30, FEED_MAX = 60, PROFILE_ITEMS = 12;
const num = v => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
const isMap = v => !!v && typeof v === 'object' && !Array.isArray(v);

export class SocialError extends Error {
  constructor(status, code, message) { super(message || code); this.status = status; this.code = code; }
}

export function createSocialStore(file) {
  let cache = null;
  return {
    read() {
      if (cache) return cache;
      try { cache = { follows: {}, ...JSON.parse(fs.readFileSync(file, 'utf8')) }; } catch { cache = { follows: {} }; }
      return cache;
    },
    write(data) {
      cache = data;
      fs.mkdirSync(path.dirname(file), { recursive: true });
      const tmp = file + '.tmp-' + process.pid;
      fs.writeFileSync(tmp, JSON.stringify(data));
      fs.renameSync(tmp, file);
    },
  };
}

const toKg = (S, w) => (S && S.unit === 'lb' ? w * 0.45359237 : w);
const isWarm = s => isMap(s) && (s.phase === 'warmup' || ((s.phase == null || s.phase === '') && s.warmup === true));
function rowsOf(s) {
  if (!isMap(s) || isWarm(s)) return [];
  return (isMap(s.sides) ? [s.sides.L, s.sides.R] : [s]).filter(r => isMap(r) && r.done === true);
}

/** One finished workout as the feed shows it. */
export function workoutCard(S, w) {
  const custom = new Map((Array.isArray(S && S.customEx) ? S.customEx : []).map(x => [String(x && x.id), String((x && x.name) || '')]));
  let sets = 0, volume = 0;
  const exercises = [];
  for (const e of Array.isArray(w.entries) ? w.entries : []) {
    if (!isMap(e) || !Array.isArray(e.sets)) continue;
    let n = 0, best = null;
    for (const s of e.sets) for (const r of rowsOf(s)) {
      n++;
      const kg = toKg(S, num(r.w)), reps = num(r.r);
      if (kg > 0 && reps > 0) { volume += kg * reps; if (!best || kg > best.kg || (kg === best.kg && reps > best.r)) best = { kg: Math.round(kg * 10) / 10, r: reps }; }
      else if (reps > 0 && !best) best = { kg: 0, r: reps };
    }
    if (!n) continue;
    sets += n;
    exercises.push({ id: String(e.id || ''), ...(custom.get(String(e.id)) ? { name: custom.get(String(e.id)) } : {}), sets: n, ...(best ? { best } : {}) });
  }
  if (!sets) return null;
  const start = num(w.start), end = num(w.end);
  return {
    type: 'workout', id: String(w.id || w.start || ''), d: workoutDayOf(w), at: start || end || 0,
    title: typeof w.name === 'string' && w.name.trim() ? w.name.trim().slice(0, 80) : '',
    min: start && end > start ? Math.round((end - start) / 60000) : 0,
    sets, volume: Math.round(volume), exercises: exercises.slice(0, 15), more: Math.max(0, exercises.length - 15),
  };
}

/** One run (an activity with sport 'run', from the GPS tracker or typed in) as the feed shows it. */
export const TRACKED = new Set(['run', 'walk', 'ride']);
export function runCard(id, a) {
  if (!isMap(a) || !TRACKED.has(a.sport) || !/^\d{4}-\d{2}-\d{2}$/.test(String(a.d || ''))) return null;
  const km = num(a.km), min = num(a.min), sec = num(a.sec) > 0 ? Math.round(num(a.sec)) : min * 60;
  if (!(km > 0) && !(min > 0)) return null;
  return {
    type: 'run', sport: a.sport, ...(a.indoor === true ? { indoor: true } : {}), id: String(id), d: a.d, at: num(a.at) || num(a._ts) || 0, title: typeof a.title === 'string' ? a.title.slice(0, 80) : '',
    km: Math.round(km * 100) / 100, min, sec, ...(km > 0 && sec > 0 ? { pace: Math.round(sec / km) } : {}),
    ...(typeof a.route === 'string' && a.route.length < 20000 ? { route: a.route } : {}),
  };
}

function itemsOf(S, sinceDay, medals = runMedals(S).byId) {
  const out = [];
  for (const w of Array.isArray(S && S.workouts) ? S.workouts : []) {
    if (!isMap(w) || !Array.isArray(w.entries)) continue;
    const d = workoutDayOf(w);
    if (!d || (sinceDay && d < sinceDay)) continue;
    const c = workoutCard(S, w);
    if (c) out.push(c);
  }
  for (const [id, a] of Object.entries(isMap(S && S.activities) ? S.activities : {})) {
    const c = runCard(id, a);
    if (c && !(sinceDay && c.d < sinceDay)) out.push(medals[id] ? { ...c, medals: medals[id] } : c);
  }
  return out.sort((a, b) => (a.d < b.d ? 1 : a.d > b.d ? -1 : b.at - a.at));
}

/**
 *   users()     → [{ id, name }]
 *   state(uid)  → synced state or null
 *   today(S)    → local YYYY-MM-DD
 *   arena       → { rating(uid), record(uid) } for the Arena numbers on a profile, optional
 */
export function createSocial({ store, users, state, today, arena = null, now = () => Date.now() }) {
  const userOf = uid => users().find(u => u.id === uid) || null;
  const playing = uid => { const S = state(uid); return S && levelGymOn(S) ? S : null; };
  const followsOf = (data, uid) => (Array.isArray(data.follows[uid]) ? data.follows[uid] : []);
  const followers = (data, uid) => Object.keys(data.follows).filter(k => followsOf(data, k).includes(uid));
  const card = (data, me, u, S) => {
    const L = computeLevel(S, today(S));
    const following = followsOf(data, me).includes(u.id), followsMe = followsOf(data, u.id).includes(me);
    return { id: u.id, name: u.name, level: L.level, rank: L.rank, following, followsMe, friend: following && followsMe };
  };

  return {
    /** Players to find and follow: all of them, or those whose name has `q`. */
    people(me, q = '') {
      const data = store.read();
      const k = String(q || '').trim().toLowerCase();
      return users().filter(u => u.id !== me && (!k || String(u.name || '').toLowerCase().includes(k)))
        .map(u => { const S = playing(u.id); return S ? card(data, me, u, S) : null; }).filter(Boolean)
        .sort((a, b) => Number(b.friend) - Number(a.friend) || Number(b.following) - Number(a.following) || b.level - a.level)
        .slice(0, 100);
    },

    profile(me, id) {
      const u = userOf(String(id || ''));
      const S = u && playing(u.id);
      if (!S) throw new SocialError(404, 'no-player', 'that player is not on LevelGym');
      const data = store.read();
      const L = computeLevel(S, today(S));
      const rm = runMedals(S);
      const all = itemsOf(S, null, rm.byId);
      const workouts = all.filter(x => x.type === 'workout'), runs = all.filter(x => x.type === 'run');
      return {
        ...card(data, me, u, S), me: u.id === me,
        xp: L.xp, into: L.into, next: L.next, stats: L.stats, streak: L.streak, bestStreak: L.bestStreak, penalty: !!L.penalty,
        followers: followers(data, u.id).length, followingCount: followsOf(data, u.id).length,
        totals: { workouts: workouts.length, runs: runs.length, km: Math.round(runs.reduce((n, r) => n + r.km, 0) * 10) / 10, volume: workouts.reduce((n, w) => n + w.volume, 0) },
        rating: arena ? arena.rating(u.id) : null, record: arena ? arena.record(u.id) : null,
        items: all.slice(0, PROFILE_ITEMS),
        runRecords: Object.fromEntries(Object.entries(rm.records).map(([k, list]) => [k, list[0]])),
      };
    },

    follow(me, body) {
      const b = isMap(body) ? body : {};
      const id = String(b.id || '');
      if (!playing(me)) throw new SocialError(409, 'levelgym-off', 'switch LevelGym on first');
      if (!id || id === me) throw new SocialError(400, 'bad-id', 'pick someone else');
      if (!userOf(id) || !playing(id)) throw new SocialError(404, 'no-player', 'that player is not on LevelGym');
      const data = store.read();
      const list = new Set(followsOf(data, me));
      if (b.follow === false) list.delete(id); else list.add(id);
      if (list.size > FOLLOW_MAX) throw new SocialError(429, 'too-many', 'following too many people');
      data.follows[me] = [...list];
      store.write(data);
      const following = list.has(id), followsMe = followsOf(data, id).includes(me);
      return { id, following, followsMe, friend: following && followsMe };
    },

    /** What the people you follow (and you) did in the last FEED_DAYS days, newest first. */
    feed(me) {
      const data = store.read();
      const ids = [me, ...followsOf(data, me)];
      const out = [];
      for (const id of ids) {
        const u = userOf(id), S = u && playing(id);
        if (!S) continue;
        const since = isoOf(now() - FEED_DAYS * 86400000);
        const L = computeLevel(S, today(S));
        const by = { id, name: u.name, level: L.level, rank: L.rank };
        for (const it of itemsOf(S, since)) out.push({ ...it, by });
      }
      return { following: followsOf(data, me).length, items: out.sort((a, b) => (a.d < b.d ? 1 : a.d > b.d ? -1 : b.at - a.at)).slice(0, FEED_MAX) };
    },

    /** Who `me` follows, for the Arena's Friends filter. */
    followsOf: me => followsOf(store.read(), me),
    friendsOf(me) { const data = store.read(); return followsOf(data, me).filter(id => followsOf(data, id).includes(me)); },
  };
}
