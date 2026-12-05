/* The Arena (LevelGym PvP): challenges between two profiles of this server, settled by the server
 * from the workouts each one already synced, never from a score a client sends. Plain functions
 * over a small store so they can be tested without the http server; arena/routes.js wires them up.
 *
 *   DATA/arena.json = { challenges: [Challenge], ratings: { uid: n }, record: { uid: { w, l, d } } }
 *
 *   Challenge = { id, kind, exId?, days, from, to, by, vs, status, created, accepted?, settled?,
 *                 notBefore?, scores?: { [uid]: n }, winner?: uid | 'draw' }
 *   status: 'pending' → 'active' → 'done', or 'declined' | 'cancelled' | 'expired'
 *
 * Only profiles that switched LevelGym on (S.levelGym.start) can be challenged or show in the
 * ranking: switching it on is the consent to appear here, and the screen says so. */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { computeLevel, arenaScore, eloAfter, ARENA_KINDS, ARENA_START_RATING, addDays, levelGymOn } from './leveling-core.js';

export const PENDING_MS = 48 * 3600 * 1000;
export const MIN_DAYS = 1;
export const MAX_DAYS = 30;
export const MAX_OPEN = 10;                // pending + active challenges one profile may hold
const KEEP_DONE = 500;                     // finished challenges kept, newest first

export const ROUTES_MAX = 12;
/** The routes (encoded polylines) of one player's runs inside a duel's window, newest first. */
export function duelRoutes(S, c) {
  const acts = S && S.activities && typeof S.activities === 'object' ? Object.entries(S.activities) : [];
  const nb = Number(c.notBefore) || 0;
  return acts
    .filter(([, a]) => a && a.sport === 'run' && typeof a.route === 'string' && a.route.length > 3 && a.route.length < 20000
      && a.d >= c.from && a.d <= c.to && !(nb > 0 && Number(a.at) > 0 && Number(a.at) < nb))
    .sort((x, y) => (Number(y[1].at) || 0) - (Number(x[1].at) || 0))
    .slice(0, ROUTES_MAX)
    .map(([id, a]) => ({ id, d: a.d, km: Number(a.km) || 0, route: a.route }));
}

export class ArenaError extends Error {
  constructor(status, code, message) { super(message || code); this.status = status; this.code = code; }
}

export function createArenaStore(file) {
  let cache = null;
  const empty = () => ({ challenges: [], ratings: {}, record: {} });
  return {
    read() {
      if (cache) return cache;
      try { cache = { ...empty(), ...JSON.parse(fs.readFileSync(file, 'utf8')) }; } catch { cache = empty(); }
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

/**
 * The Arena over a store and the server's own views of profiles:
 *   users()      → [{ id, name }] (enabled profiles)
 *   state(uid)   → the profile's synced state, or null
 *   today(S)     → that profile's local YYYY-MM-DD
 *   now()        → ms
 */
export function createArena({ store, users, state, today, now = () => Date.now() }) {
  const rating = (data, uid) => data.ratings[uid] ?? ARENA_START_RATING;
  const record = (data, uid) => data.record[uid] || { w: 0, l: 0, d: 0 };
  const userOf = uid => users().find(u => u.id === uid) || null;
  const playing = uid => { const S = state(uid); return S && levelGymOn(S) ? S : null; };

  function player(data, u) {
    const S = playing(u.id);
    if (!S) return null;
    const L = computeLevel(S, today(S));
    return { id: u.id, name: u.name, level: L.level, rank: L.rank, xp: L.xp, stats: L.stats, streak: L.streak, penalty: !!L.penalty, rating: rating(data, u.id), record: record(data, u.id) };
  }

  // Expire, settle: whatever time has decided since the last look. Returns whether anything changed.
  function tick(data) {
    let changed = false;
    const t = now();
    for (const c of data.challenges) {
      if (c.status === 'pending' && t - c.created > PENDING_MS) { c.status = 'expired'; changed = true; }
      if (c.status !== 'active') continue;
      const S1 = state(c.by), S2 = state(c.vs);
      const day = today(S1 || S2 || {});
      if (day <= c.to) continue;
      const a = S1 ? arenaScore(S1, c, c.to) : 0, b = S2 ? arenaScore(S2, c, c.to) : 0;
      c.scores = { [c.by]: a, [c.vs]: b };
      c.winner = a > b ? c.by : b > a ? c.vs : 'draw';
      c.status = 'done';
      c.settled = t;
      const ra = rating(data, c.by), rb = rating(data, c.vs);
      const res = a > b ? 1 : a < b ? 0 : 0.5;
      data.ratings[c.by] = eloAfter(ra, rb, res);
      data.ratings[c.vs] = eloAfter(rb, ra, 1 - res);
      const ka = record(data, c.by), kb = record(data, c.vs);
      if (res === 1) { ka.w++; kb.l++; } else if (res === 0) { ka.l++; kb.w++; } else { ka.d++; kb.d++; }
      data.record[c.by] = ka; data.record[c.vs] = kb;
      changed = true;
    }
    if (changed) {
      const open = data.challenges.filter(c => c.status === 'pending' || c.status === 'active');
      const closed = data.challenges.filter(c => !(c.status === 'pending' || c.status === 'active'))
        .sort((x, y) => (y.settled || y.created) - (x.settled || x.created)).slice(0, KEEP_DONE);
      data.challenges = [...open, ...closed];
    }
    return changed;
  }

  function view(data, c, uid) {
    const out = { ...c, mine: c.by === uid, byName: userOf(c.by)?.name || '?', vsName: userOf(c.vs)?.name || '?' };
    if (c.status === 'active') {
      const S1 = state(c.by), S2 = state(c.vs);
      out.scores = { [c.by]: S1 ? arenaScore(S1, c, today(S1)) : 0, [c.vs]: S2 ? arenaScore(S2, c, today(S2)) : 0 };
    }
    // A running duel carries both players' GPS routes from its window, for the duel map.
    if (c.kind === 'run' && (c.status === 'active' || c.status === 'done')) {
      out.routes = { [c.by]: duelRoutes(state(c.by), c), [c.vs]: duelRoutes(state(c.vs), c) };
    }
    return out;
  }

  return {
    /** Everything the Arena screen shows to `uid`. */
    rating(uid) { return rating(store.read(), uid); },
    record(uid) { return record(store.read(), uid); },

    overview(uid, { follows = [], friends = [] } = {}) {
      const data = store.read();
      if (tick(data)) store.write(data);
      const me = userOf(uid);
      const players = users().map(u => player(data, u)).filter(Boolean)
        .sort((a, b) => b.rating - a.rating || b.level - a.level || b.xp - a.xp);
      players.forEach((p, i) => { p.place = i + 1; p.following = follows.includes(p.id); p.friend = friends.includes(p.id); });
      const mine = data.challenges.filter(c => c.by === uid || c.vs === uid).slice(0, 60).map(c => view(data, c, uid));
      return { on: !!playing(uid), me: players.find(p => p.id === uid) || (me ? { id: uid, name: me.name } : null), players, challenges: mine, kinds: ARENA_KINDS, limits: { minDays: MIN_DAYS, maxDays: MAX_DAYS } };
    },

    challenge(uid, body) {
      const b = body && typeof body === 'object' ? body : {};
      if (!playing(uid)) throw new ArenaError(409, 'levelgym-off', 'switch LevelGym on first');
      const vs = String(b.opponent || '');
      if (!vs || vs === uid) throw new ArenaError(400, 'bad-opponent', 'pick someone else');
      if (!userOf(vs) || !playing(vs)) throw new ArenaError(404, 'no-player', 'that player is not in the Arena');
      const kind = String(b.kind || '');
      if (!ARENA_KINDS.includes(kind)) throw new ArenaError(400, 'bad-kind', 'unknown challenge');
      const days = Math.floor(Number(b.days));
      if (!(days >= MIN_DAYS && days <= MAX_DAYS)) throw new ArenaError(400, 'bad-days', `days must be ${MIN_DAYS}–${MAX_DAYS}`);
      let exId;
      if (kind === 'strength') {
        exId = String(b.exId || '').slice(0, 80);
        if (!exId) throw new ArenaError(400, 'bad-exercise', 'pick an exercise');
      }
      const data = store.read();
      tick(data);
      const open = c => c.status === 'pending' || c.status === 'active';
      if (data.challenges.filter(c => open(c) && (c.by === uid || c.vs === uid)).length >= MAX_OPEN) throw new ArenaError(429, 'too-many', 'too many open challenges');
      if (data.challenges.some(c => open(c) && ((c.by === uid && c.vs === vs) || (c.by === vs && c.vs === uid)) && c.kind === kind)) throw new ArenaError(409, 'duplicate', 'you already have this challenge with them');
      const c = { id: 'ch_' + crypto.randomBytes(8).toString('hex'), kind, days, by: uid, vs, status: 'pending', created: now() };
      if (exId) c.exId = exId;
      if (typeof b.exName === 'string') c.exName = b.exName.slice(0, 80);
      data.challenges.unshift(c);
      store.write(data);
      return view(data, c, uid);
    },

    respond(uid, body) {
      const b = body && typeof body === 'object' ? body : {};
      const data = store.read();
      tick(data);
      const c = data.challenges.find(x => x.id === b.id);
      if (!c || (c.by !== uid && c.vs !== uid)) throw new ArenaError(404, 'not-found', 'no such challenge');
      const action = String(b.action || '');
      if (action === 'cancel') {
        if (c.by !== uid || c.status !== 'pending') throw new ArenaError(409, 'not-pending', 'only a pending challenge you sent can be cancelled');
        c.status = 'cancelled';
      } else if (action === 'decline') {
        if (c.vs !== uid || c.status !== 'pending') throw new ArenaError(409, 'not-pending', 'nothing to decline');
        c.status = 'declined';
      } else if (action === 'accept') {
        if (c.vs !== uid || c.status !== 'pending') throw new ArenaError(409, 'not-pending', 'nothing to accept');
        if (!playing(uid)) throw new ArenaError(409, 'levelgym-off', 'switch LevelGym on first');
        const from = today(state(uid) || {});
        c.status = 'active';
        c.accepted = now();
        c.notBefore = c.accepted;
        c.from = from;
        c.to = addDays(from, c.days - 1);
      } else throw new ArenaError(400, 'bad-action', 'accept, decline or cancel');
      c.settled = c.status === 'active' ? undefined : now();
      store.write(data);
      return view(data, c, uid);
    },

    /** Settle due challenges now (the server also calls this on a timer). */
    tick() { const data = store.read(); if (tick(data)) store.write(data); },
  };
}
