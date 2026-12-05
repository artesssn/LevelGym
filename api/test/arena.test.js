import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createArena, createArenaStore, PENDING_MS } from '../arena/arena.js';

const workout = (d, w, r, n = 1, id = 'bench') => ({ d, start: new Date(d + 'T10:00:00').getTime(), entries: [{ id, sets: Array.from({ length: n }, () => ({ w, r, done: true })) }] });

function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'arena-'));
  let t = new Date('2026-12-01T09:00:00').getTime();
  let day = '2026-12-01';
  const states = {
    a: { unit: 'kg', levelGym: { start: '2026-11-01' }, workouts: [], bodyweight: [{ d: '2026-01-01', w: 80 }], activities: {} },
    b: { unit: 'kg', levelGym: { start: '2026-11-01' }, workouts: [], bodyweight: [{ d: '2026-01-01', w: 80 }], activities: {} },
    c: { unit: 'kg', workouts: [] },          // never switched LevelGym on
  };
  const arena = createArena({
    store: createArenaStore(path.join(dir, 'arena.json')),
    users: () => [{ id: 'a', name: 'Ana' }, { id: 'b', name: 'Bia' }, { id: 'c', name: 'Caio' }],
    state: uid => states[uid] || null,
    today: () => day,
    now: () => t,
  });
  return { arena, states, dir, setDay: d => { day = d; t = new Date(d + 'T09:00:00').getTime(); }, addMs: ms => { t += ms; } };
}

test('only LevelGym players are listed and can be challenged', () => {
  const { arena } = setup();
  const o = arena.overview('a');
  assert.deepEqual(o.players.map(p => p.name).sort(), ['Ana', 'Bia']);
  assert.throws(() => arena.challenge('a', { opponent: 'c', kind: 'volume', days: 7 }), { code: 'no-player' });
  assert.throws(() => arena.challenge('c', { opponent: 'a', kind: 'volume', days: 7 }), { code: 'levelgym-off' });
  assert.throws(() => arena.challenge('a', { opponent: 'a', kind: 'volume', days: 7 }), { code: 'bad-opponent' });
  assert.throws(() => arena.challenge('a', { opponent: 'b', kind: 'nope', days: 7 }), { code: 'bad-kind' });
  assert.throws(() => arena.challenge('a', { opponent: 'b', kind: 'volume', days: 99 }), { code: 'bad-days' });
  assert.throws(() => arena.challenge('a', { opponent: 'b', kind: 'strength', days: 7 }), { code: 'bad-exercise' });
});

test('a duel runs from accept to settle, scored by the server', () => {
  const { arena, states, setDay, addMs } = setup();
  const c = arena.challenge('a', { opponent: 'b', kind: 'volume', days: 3 });
  assert.equal(c.status, 'pending');
  assert.throws(() => arena.challenge('b', { opponent: 'a', kind: 'volume', days: 3 }), { code: 'duplicate' });
  assert.throws(() => arena.respond('a', { id: c.id, action: 'accept' }), { code: 'not-pending' });
  // A session logged before the accept does not count.
  states.a.workouts.push({ ...workout('2026-12-01', 200, 10, 5), start: new Date('2026-12-01T08:00:00').getTime() });
  addMs(60000);
  const on = arena.respond('b', { id: c.id, action: 'accept' });
  assert.equal(on.status, 'active');
  assert.equal(on.from, '2026-12-01');
  assert.equal(on.to, '2026-12-03');
  addMs(3600000);
  states.a.workouts.push(workout('2026-12-02', 80, 10, 3));
  states.b.workouts.push(workout('2026-12-02', 100, 10, 3));
  setDay('2026-12-02');
  const live = arena.overview('a').challenges.find(x => x.id === c.id);
  assert.equal(live.scores.a, 30);
  assert.equal(live.scores.b, 37.5);
  setDay('2026-12-04');
  const o = arena.overview('a');
  const done = o.challenges.find(x => x.id === c.id);
  assert.equal(done.status, 'done');
  assert.equal(done.winner, 'b');
  const bia = o.players.find(p => p.id === 'b'), ana = o.players.find(p => p.id === 'a');
  assert.equal(bia.rating, 1016);
  assert.equal(ana.rating, 984);
  assert.deepEqual(bia.record, { w: 1, l: 0, d: 0 });
  assert.equal(o.players[0].id, 'b');
});

test('a pending challenge expires, and can be declined or cancelled', () => {
  const { arena, addMs } = setup();
  const x = arena.challenge('a', { opponent: 'b', kind: 'run', days: 7 });
  const y = arena.challenge('a', { opponent: 'b', kind: 'frequency', days: 7 });
  const z = arena.challenge('a', { opponent: 'b', kind: 'strength', days: 7, exId: 'bench', exName: 'Supino' });
  assert.equal(arena.respond('b', { id: y.id, action: 'decline' }).status, 'declined');
  assert.equal(arena.respond('a', { id: z.id, action: 'cancel' }).status, 'cancelled');
  addMs(PENDING_MS + 1000);
  assert.equal(arena.overview('a').challenges.find(c => c.id === x.id).status, 'expired');
});

test('the store survives a restart', () => {
  const { arena, dir } = setup();
  arena.challenge('a', { opponent: 'b', kind: 'xp', days: 7 });
  const raw = JSON.parse(fs.readFileSync(path.join(dir, 'arena.json'), 'utf8'));
  assert.equal(raw.challenges.length, 1);
});

test('a running duel carries the routes of both players from its window', async () => {
  const { arena, states, addMs } = setup();
  const c = arena.challenge('a', { opponent: 'b', kind: 'run', days: 3 });
  addMs(60000);
  const on = arena.respond('b', { id: c.id, action: 'accept' });
  states.a.activities = { r1: { d: on.from, sport: 'run', km: 3, min: 18, at: new Date(on.from + 'T12:00:00').getTime(), route: '_p~iF~ps|U' }, old: { d: on.from, sport: 'run', km: 9, min: 50, at: 1, route: '_p~iF~ps|U' } };
  states.b.activities = { x: { d: on.from, sport: 'run', km: 2, min: 12, at: new Date(on.from + 'T13:00:00').getTime() } };
  const v = arena.overview('a').challenges.find(x => x.id === c.id);
  assert.deepEqual(v.routes.a.map(r => r.id), ['r1']);   // started before the accept: left out
  assert.deepEqual(v.routes.b, []);                     // no GPS route
});
