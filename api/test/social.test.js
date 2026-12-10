import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createSocial, createSocialStore, workoutCard, runCard } from '../arena/social.js';

const day = '2026-12-04';
const w = (d, sets, extra = {}) => ({ id: 'w' + d, d, start: new Date(d + 'T10:00:00').getTime(), end: new Date(d + 'T11:05:00').getTime(), name: 'Peito', entries: [{ id: 'bench', sets }], ...extra });
const on = extra => ({ unit: 'kg', levelGym: { start: '2026-11-01' }, workouts: [], activities: {}, bodyweight: [{ d: '2026-01-01', w: 80 }], ...extra });

function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'social-'));
  const states = {
    a: on({ workouts: [w('2026-12-02', [{ w: 80, r: 8, done: true }, { w: 80, r: 6, done: true }, { w: 40, r: 10, done: true, phase: 'warmup' }])] }),
    b: on({ activities: { r1: { d: '2026-12-03', sport: 'run', km: 5, min: 27, route: 'abc', _ts: 5 }, x: { _ts: 1 } } }),
    c: { unit: 'kg', workouts: [] },
  };
  const social = createSocial({
    store: createSocialStore(path.join(dir, 'social.json')),
    users: () => [{ id: 'a', name: 'Ana' }, { id: 'b', name: 'Bruno' }, { id: 'c', name: 'Caio' }],
    state: uid => states[uid] || null,
    today: () => day,
    now: () => new Date(day + 'T12:00:00').getTime(),
    arena: { rating: () => 1016, record: () => ({ w: 1, l: 0, d: 0 }) },
  });
  return { social, states, dir };
}

test('a workout card counts done work sets, volume and the best set', () => {
  const S = on();
  const c = workoutCard(S, w(day, [{ w: 80, r: 8, done: true }, { w: 85, r: 5, done: true }, { w: 90, r: 3, done: false }, { w: 40, r: 10, done: true, phase: 'warmup' }]));
  assert.equal(c.sets, 2);
  assert.equal(c.volume, 80 * 8 + 85 * 5);
  assert.deepEqual(c.exercises[0].best, { kg: 85, r: 5 });
  assert.equal(c.min, 65);
  assert.equal(workoutCard(S, w(day, [{ w: 80, r: 8 }])), null);
});

test('a run card has pace and keeps its route', () => {
  assert.equal(runCard('r', { d: day, sport: 'run', km: 0.2, min: 1, sec: 80 }).pace, 400);
  assert.deepEqual(runCard('r', { d: day, sport: 'run', km: 5, min: 25, route: 'xyz' }), { type: 'run', sport: 'run', id: 'r', d: day, at: 0, title: '', km: 5, min: 25, sec: 1500, pace: 300, route: 'xyz' });
  assert.equal(runCard('w', { d: day, sport: 'walk', km: 3, min: 40 }).sport, 'walk');
  assert.equal(runCard('t', { d: day, sport: 'run', indoor: true, km: 5, min: 27 }).indoor, true);
  assert.equal(runCard('r', { d: day, sport: 'swim', km: 1, min: 25 }), null);
  assert.equal(runCard('r', { _ts: 1 }), null);
});

test('people lists only LevelGym players, search by name', () => {
  const { social } = setup();
  assert.deepEqual(social.people('a').map(p => p.name), ['Bruno']);
  assert.deepEqual(social.people('a', 'bru').map(p => p.name), ['Bruno']);
  assert.deepEqual(social.people('a', 'zzz'), []);
});

test('following, friends and the feed', () => {
  const { social, dir } = setup();
  assert.throws(() => social.follow('c', { id: 'a' }), { code: 'levelgym-off' });
  assert.throws(() => social.follow('a', { id: 'c' }), { code: 'no-player' });
  assert.throws(() => social.follow('a', { id: 'a' }), { code: 'bad-id' });
  assert.deepEqual(social.follow('a', { id: 'b' }), { id: 'b', following: true, followsMe: false, friend: false });
  assert.deepEqual(social.feed('a').items.map(i => [i.type, i.by.name]), [['run', 'Bruno'], ['workout', 'Ana']]);
  assert.equal(social.feed('b').items.length, 1);            // Bruno follows nobody: only his own
  assert.equal(social.follow('b', { id: 'a' }).friend, true);
  assert.deepEqual(social.friendsOf('a'), ['b']);
  assert.equal(social.follow('a', { id: 'b', follow: false }).following, false);
  assert.deepEqual(social.friendsOf('a'), []);
  assert.ok(fs.existsSync(path.join(dir, 'social.json')));
});

test('a profile has level, totals, Arena numbers and the latest items', () => {
  const { social } = setup();
  social.follow('a', { id: 'b' });
  const p = social.profile('a', 'b');
  assert.equal(p.name, 'Bruno');
  assert.equal(p.following, true);
  assert.equal(p.followers, 1);
  assert.deepEqual(p.totals, { workouts: 0, runs: 1, km: 5, volume: 0 });
  assert.equal(p.rating, 1016);
  assert.equal(p.items[0].route, 'abc');
  assert.deepEqual(p.items[0].medals, [{ key: '5k', sec: 1620, place: 1 }]);
  assert.deepEqual(p.runRecords['5k'], { id: 'r1', d: '2026-12-03', sec: 1620 });
  assert.throws(() => social.profile('a', 'c'), { code: 'no-player' });
});
