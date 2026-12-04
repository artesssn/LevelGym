import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createSupabaseSync, supabaseConfig } from '../supabase-sync.js';

// A Supabase Storage stand-in: the five calls supabase-sync.js makes, kept in a Map.
function fakeSupabase(key = 'k') {
  const buckets = new Map();
  const calls = [];
  const fetchImpl = async (url, init) => {
    const u = new URL(url), m = init.method;
    calls.push(m + ' ' + u.pathname);
    // As the platform does: the key on apikey; a Bearer that is there must be a JWT or the same value.
    const bearer = init.headers.Authorization;
    if (init.headers.apikey !== key || (bearer && key.startsWith('sb_'))) return new Response('{"error":"auth"}', { status: 401 });
    const json = (o, s = 200) => new Response(JSON.stringify(o), { status: s });
    if (m === 'POST' && u.pathname === '/storage/v1/bucket') {
      const { id } = JSON.parse(init.body);
      if (buckets.has(id)) return json({ error: 'exists' }, 409);
      buckets.set(id, new Map()); return json({ name: id });
    }
    let r;
    if ((r = /^\/storage\/v1\/object\/list\/([^/]+)$/.exec(u.pathname)) && m === 'POST') {
      const b = buckets.get(decodeURIComponent(r[1])), { prefix } = JSON.parse(init.body);
      const p = prefix ? prefix + '/' : '';
      const names = new Map();
      for (const k of b.keys()) if (k.startsWith(p)) {
        const rest = k.slice(p.length), i = rest.indexOf('/');
        if (i < 0) names.set(rest, { name: rest, id: 'f' });
        else names.set(rest.slice(0, i), { name: rest.slice(0, i), id: null });
      }
      return json([...names.values()]);
    }
    if ((r = /^\/storage\/v1\/object\/([^/]+)$/.exec(u.pathname)) && m === 'DELETE') {
      const b = buckets.get(decodeURIComponent(r[1]));
      for (const p of JSON.parse(init.body).prefixes) b.delete(p);
      return json([]);
    }
    if ((r = /^\/storage\/v1\/object\/([^/]+)\/(.+)$/.exec(u.pathname))) {
      const b = buckets.get(decodeURIComponent(r[1])), p = r[2].split('/').map(decodeURIComponent).join('/');
      if (m === 'POST') { b.set(p, Buffer.from(init.body)); return json({ Key: p }); }
      if (m === 'GET') return b.has(p) ? new Response(b.get(p)) : json({ error: 'not found' }, 404);
    }
    return json({ error: 'unexpected' }, 500);
  };
  return { fetchImpl, buckets, calls };
}

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'sbsync-'));
const quiet = { error() {} };

test('off unless both the URL and the key are set', () => {
  assert.equal(supabaseConfig({}), null);
  assert.equal(supabaseConfig({ SUPABASE_URL: 'https://x.supabase.co' }), null);
  assert.deepEqual(supabaseConfig({ SUPABASE_URL: 'https://x.supabase.co/', SUPABASE_SERVICE_KEY: 's' }), { url: 'https://x.supabase.co', key: 's', bucket: 'levelgym-data' });
  assert.equal(supabaseConfig({ SUPABASE_URL: 'https://x.supabase.co', SUPABASE_SECRET_KEY: 'sb_secret_1' }).key, 'sb_secret_1');
});

test('uploads new and changed files, never temp files, and removes deleted ones', async () => {
  const sb = fakeSupabase(), dir = tmp();
  const s = createSupabaseSync({ url: 'https://x.supabase.co', key: 'k', bucket: 'b', dir, fetchImpl: sb.fetchImpl, log: quiet });
  assert.equal(await s.restore(), 0);                     // makes the bucket, nothing there yet
  fs.writeFileSync(path.join(dir, 'db.json'), '{"users":[]}');
  fs.mkdirSync(path.join(dir, 'uploads', 'u1'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'uploads', 'u1', 'a b.webp'), Buffer.from([1, 2, 3]));
  fs.writeFileSync(path.join(dir, 'state-x.json.tmp'), 'half');
  fs.writeFileSync(path.join(dir, 'arena.json.tmp-42'), 'half');
  assert.deepEqual(await s.sync(), { up: 2, gone: 0 });
  const b = sb.buckets.get('b');
  assert.deepEqual([...b.keys()].sort(), ['db.json', 'uploads/u1/a b.webp']);
  assert.deepEqual(await s.sync(), { up: 0, gone: 0 });   // nothing changed: nothing sent
  fs.writeFileSync(path.join(dir, 'db.json'), '{"users":[1]}');
  fs.rmSync(path.join(dir, 'uploads', 'u1', 'a b.webp'));
  assert.deepEqual(await s.sync(), { up: 1, gone: 1 });
  assert.equal(b.get('db.json').toString(), '{"users":[1]}');
  assert.equal(b.has('uploads/u1/a b.webp'), false);
});

test('a fresh start restores everything, folders included, and then sends nothing back', async () => {
  const sb = fakeSupabase(), first = tmp(), second = tmp();
  const a = createSupabaseSync({ url: 'https://x.supabase.co', key: 'k', bucket: 'b', dir: first, fetchImpl: sb.fetchImpl, log: quiet });
  await a.restore();
  fs.writeFileSync(path.join(first, 'db.json'), '{"users":["ana"]}');
  fs.mkdirSync(path.join(first, 'shared', 'x'), { recursive: true });
  fs.writeFileSync(path.join(first, 'shared', 'x', 'item.json'), '{}');
  await a.flush();
  const b = createSupabaseSync({ url: 'https://x.supabase.co', key: 'k', bucket: 'b', dir: second, fetchImpl: sb.fetchImpl, log: quiet });
  assert.equal(await b.restore(), 2);
  assert.equal(fs.readFileSync(path.join(second, 'db.json'), 'utf8'), '{"users":["ana"]}');
  assert.equal(fs.readFileSync(path.join(second, 'shared', 'x', 'item.json'), 'utf8'), '{}');
  assert.deepEqual(await b.sync(), { up: 0, gone: 0 });
});

test('a new secret key goes on the apikey header only', async () => {
  const sb = fakeSupabase('sb_secret_abc'), dir = tmp();
  const s = createSupabaseSync({ url: 'https://x.supabase.co', key: 'sb_secret_abc', bucket: 'b', dir, fetchImpl: sb.fetchImpl, log: quiet });
  assert.equal(await s.restore(), 0);
  fs.writeFileSync(path.join(dir, 'db.json'), '{}');
  assert.deepEqual(await s.sync(), { up: 1, gone: 0 });
});

test('a wrong key fails loudly', async () => {
  const sb = fakeSupabase('right'), dir = tmp();
  const s = createSupabaseSync({ url: 'https://x.supabase.co', key: 'wrong', bucket: 'b', dir, fetchImpl: sb.fetchImpl, log: quiet });
  await assert.rejects(s.restore(), /401/);
});
