// LevelGym on Render (or any host that gives one port and no lasting disk): one process that
//   1. restores the data folder from Supabase (api/supabase-sync.js), and refuses to start if it
//      cannot, so an empty folder never overwrites the real data;
//   2. runs the API (api/server.js) on an inside port;
//   3. serves the app, the exercise pictures and /api on Render's PORT, one origin, as passkeys
//      and the session cookie need;
//   4. sends changed files to Supabase every few seconds, and the last ones when Render stops it.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { supabaseConfig, createSupabaseSync } from '../../api/supabase-sync.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const WEB = process.env.WEB_DIR || path.join(ROOT, 'web-dist');
const MEDIA = process.env.MEDIA_DIR || path.join(ROOT, 'catalogue', 'media');
const DATA = process.env.DATA_DIR || path.join(ROOT, 'data');
const PORT = +(process.env.PORT || 10000);
const API_PORT = +(process.env.API_PORT || 3001);
const ORIGIN = process.env.ORIGIN || process.env.RENDER_EXTERNAL_URL || `http://localhost:${PORT}`;
const RP_ID = process.env.RP_ID || process.env.RENDER_EXTERNAL_HOSTNAME || new URL(ORIGIN).hostname;
const SYNC_MS = +(process.env.SUPABASE_SYNC_MS || 5000);

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.wasm': 'application/wasm', '.mp3': 'audio/mpeg', '.mp4': 'video/mp4', '.wav': 'audio/wav', '.txt': 'text/plain' };
const SECURITY = { 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'same-origin', 'X-Frame-Options': 'SAMEORIGIN', 'Strict-Transport-Security': 'max-age=31536000' };

const sleep = ms => new Promise(r => setTimeout(r, ms));
const log = (...a) => console.log('[levelgym]', ...a);

async function main() {
  fs.mkdirSync(DATA, { recursive: true });
  const cfg = supabaseConfig();
  let sync = null;
  if (cfg) {
    sync = createSupabaseSync({ ...cfg, dir: DATA });
    let n = null;
    for (let i = 1; i <= 5 && n === null; i++) {
      try { n = await sync.restore(); }
      catch (e) { console.error(`[levelgym] restore from Supabase failed (try ${i}/5):`, e.message); await sleep(3000 * i); }
    }
    if (n === null) { console.error('[levelgym] could not read the data from Supabase; not starting, so nothing gets overwritten'); process.exit(1); }
    log(`restored ${n} file(s) from Supabase bucket "${cfg.bucket}"`);
  } else {
    log('SUPABASE_URL / SUPABASE_SECRET_KEY not set: data stays on this disk only');
  }

  const api = spawn(process.execPath, [path.join(ROOT, 'api', 'server.js')], {
    env: { ...process.env, PORT: String(API_PORT), LISTEN_HOST: '127.0.0.1', DATA_DIR: DATA, ORIGIN, RP_ID },
    stdio: 'inherit',
  });
  let stopping = false;
  api.on('exit', code => { if (!stopping) { console.error('[levelgym] the API stopped with code', code); shutdown(1); } });

  for (let i = 0; i < 60; i++) {
    const ok = await new Promise(r => http.get({ host: '127.0.0.1', port: API_PORT, path: '/api/health' }, res => { res.resume(); r(res.statusCode === 200); }).on('error', () => r(false)));
    if (ok) break;
    await sleep(500);
  }
  if (sync) sync.start(SYNC_MS);

  const send = (res, file, cache) => fs.stat(file, (err, st) => {
    if (err || !st.isFile()) { res.writeHead(404, SECURITY); return res.end('not found'); }
    res.writeHead(200, { ...SECURITY, 'Content-Type': TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream', 'Content-Length': st.size, 'Cache-Control': cache });
    fs.createReadStream(file).pipe(res);
  });
  const inside = (base, p) => { const f = path.normalize(path.join(base, p)); return f.startsWith(base + path.sep) || f === base ? f : null; };

  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/.well-known/')) {
      const headers = { ...req.headers, 'x-forwarded-for': req.headers['x-forwarded-for'] || req.socket.remoteAddress };
      const up = http.request({ host: '127.0.0.1', port: API_PORT, path: req.url, method: req.method, headers }, r => { res.writeHead(r.statusCode, r.headers); r.pipe(res); });
      up.on('error', () => { if (!res.headersSent) { res.writeHead(502, { 'Content-Type': 'application/json' }); res.end('{"error":"the server is starting, try again in a moment"}'); } });
      return req.pipe(up);
    }
    if (url.pathname === '/healthz') { res.writeHead(200); return res.end('ok'); }
    if (url.pathname.startsWith('/exercise-media/')) {
      const f = inside(MEDIA, decodeURIComponent(url.pathname.slice('/exercise-media/'.length)));
      return f ? send(res, f, 'public, max-age=604800') : (res.writeHead(404), res.end());
    }
    const rel = decodeURIComponent(url.pathname);
    const f = inside(WEB, rel);
    if (f && fs.existsSync(f) && fs.statSync(f).isFile()) return send(res, f, /\/assets\/.+-[A-Za-z0-9_-]{8,}\.(js|css)$/.test(rel) ? 'public, max-age=31536000, immutable' : 'no-cache');
    send(res, path.join(WEB, 'index.html'), 'no-cache');
  });
  server.listen(PORT, '0.0.0.0', () => log(`LevelGym on port ${PORT}, origin ${ORIGIN}`));

  async function shutdown(code = 0) {
    if (stopping) return;
    stopping = true;
    log('stopping: saving the last changes');
    server.close();
    api.kill('SIGTERM');
    await Promise.race([new Promise(r => api.once('exit', r)), sleep(8000)]);
    if (sync) { try { const r = await sync.flush(); log(`sent ${r.up} file(s), removed ${r.gone}`); } catch (e) { console.error('[levelgym] last sync failed:', e.message); } }
    process.exit(code);
  }
  process.on('SIGTERM', () => shutdown(0));
  process.on('SIGINT', () => shutdown(0));
}

main().catch(e => { console.error(e); process.exit(1); });
