/* LevelGym on a host without a lasting disk (Render's free plan): the data folder lives in a
 * private Supabase Storage bucket. restore() fills DATA_DIR from the bucket before the server
 * reads anything; then every few seconds the files that changed go up and the ones removed are
 * removed there too; flush() sends the last changes when the host stops the process.
 *
 * Nothing in server.js knows about it: the server keeps reading and writing its JSON files as it
 * always has. With SUPABASE_URL unset nothing here runs.
 *
 *   SUPABASE_URL          https://<project>.supabase.co
 *   SUPABASE_SECRET_KEY   a secret key (sb_secret_…), as the Supabase dashboard names it; the
 *                         legacy service_role key also works. SUPABASE_SERVICE_KEY is read too.
 *   SUPABASE_BUCKET       default "levelgym-data"
 */
import fs from 'node:fs';
import path from 'node:path';

// Half-written files (durable.js writes a temp file, then renames it) never go up.
const SKIP = /(^|\/)(\.tmp|[^/]*\.tmp-[^/]*|[^/]*\.tmp|[^/]*~)$/;

export function supabaseConfig(env = process.env) {
  const url = String(env.SUPABASE_URL || '').replace(/\/+$/, '');
  const key = String(env.SUPABASE_SECRET_KEY || env.SUPABASE_SERVICE_KEY || '');
  if (!url || !key) return null;
  return { url, key, bucket: String(env.SUPABASE_BUCKET || 'levelgym-data') };
}

export function createSupabaseSync({ url, key, bucket, dir, fetchImpl = globalThis.fetch, log = console }) {
  // New secret keys (sb_secret_…) are not JWTs: they go on the apikey header only. A legacy
  // service_role key (a JWT) goes on both, as it always has.
  const H = key.startsWith('sb_') ? { apikey: key } : { Authorization: `Bearer ${key}`, apikey: key };
  const enc = p => p.split('/').map(encodeURIComponent).join('/');
  const seen = new Map();      // relative path -> "mtimeMs:size" as last uploaded or restored
  let busy = null;

  async function call(method, p, { body, headers = {}, ok = [200] } = {}) {
    const res = await fetchImpl(url + p, { method, headers: { ...H, ...headers }, body });
    if (!ok.includes(res.status)) {
      const text = await res.text().catch(() => '');
      const e = new Error(`supabase ${method} ${p}: ${res.status} ${text.slice(0, 200)}`);
      e.status = res.status;
      throw e;
    }
    return res;
  }

  async function ensureBucket() {
    const res = await fetchImpl(url + '/storage/v1/bucket', {
      method: 'POST', headers: { ...H, 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: bucket, name: bucket, public: false }),
    });
    // 200 made it; 400/409 "already exists" is fine too.
    if (![200, 201, 400, 409].includes(res.status)) throw new Error(`supabase bucket: ${res.status} ${(await res.text().catch(() => '')).slice(0, 200)}`);
  }

  async function list(prefix = '') {
    const out = [];
    for (let offset = 0; ; offset += 1000) {
      const res = await call('POST', `/storage/v1/object/list/${encodeURIComponent(bucket)}`, {
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prefix, limit: 1000, offset, sortBy: { column: 'name', order: 'asc' } }),
      });
      const page = await res.json();
      for (const e of page) {
        const p = prefix ? prefix + '/' + e.name : e.name;
        if (e.id == null) out.push(...await list(p));     // a folder
        else out.push(p);
      }
      if (page.length < 1000) break;
    }
    return out;
  }

  function walk(base = dir, rel = '') {
    const out = [];
    let names = [];
    try { names = fs.readdirSync(path.join(base, rel), { withFileTypes: true }); } catch { return out; }
    for (const d of names) {
      const r = rel ? rel + '/' + d.name : d.name;
      if (d.isDirectory()) out.push(...walk(base, r));
      else if (d.isFile() && !SKIP.test(r)) out.push(r);
    }
    return out;
  }
  const stamp = rel => { try { const st = fs.statSync(path.join(dir, rel)); return `${st.mtimeMs}:${st.size}`; } catch { return null; } };

  /** Fills DATA_DIR from the bucket. Returns how many files came down. */
  async function restore() {
    await ensureBucket();
    fs.mkdirSync(dir, { recursive: true });
    const files = await list('');
    for (const rel of files) {
      const res = await call('GET', `/storage/v1/object/${encodeURIComponent(bucket)}/${enc(rel)}`);
      const buf = Buffer.from(await res.arrayBuffer());
      const file = path.join(dir, rel);
      if (!file.startsWith(path.resolve(dir))) continue;
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, buf);
      seen.set(rel, stamp(rel));
    }
    return files.length;
  }

  /** Uploads what changed since the last look and removes what was deleted. */
  async function syncOnce() {
    const now = new Set(walk());
    let up = 0, gone = 0;
    for (const rel of now) {
      const s = stamp(rel);
      if (!s || seen.get(rel) === s) continue;
      let body;
      try { body = fs.readFileSync(path.join(dir, rel)); } catch { continue; }
      await call('POST', `/storage/v1/object/${encodeURIComponent(bucket)}/${enc(rel)}`, {
        body, headers: { 'Content-Type': 'application/octet-stream', 'x-upsert': 'true' },
      });
      seen.set(rel, s);
      up++;
    }
    const removed = [...seen.keys()].filter(rel => !now.has(rel));
    if (removed.length) {
      await call('DELETE', `/storage/v1/object/${encodeURIComponent(bucket)}`, {
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ prefixes: removed }),
      });
      removed.forEach(rel => seen.delete(rel));
      gone = removed.length;
    }
    return { up, gone };
  }

  // One sync at a time; a call while one runs waits for it and then runs again.
  function sync() {
    const run = (busy || Promise.resolve()).catch(() => {}).then(syncOnce);
    busy = run.finally(() => { if (busy === run) busy = null; });
    return run;
  }

  let timer = null;
  return {
    restore, sync,
    start(everyMs = 5000) {
      const tick = () => sync().catch(e => log.error('supabase sync:', e.message)).finally(() => { timer = setTimeout(tick, everyMs); timer.unref?.(); });
      timer = setTimeout(tick, everyMs);
      timer.unref?.();
    },
    async flush() { if (timer) clearTimeout(timer); return sync(); },
  };
}
