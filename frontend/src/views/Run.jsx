// LevelGym: the run tracker. GPS while the screen is on (a Wake Lock keeps it on where the browser
// allows), the route drawn live, distance, time and pace; saved as a run in S.activities, where
// it counts for XP, the daily quest and the Arena's running duels (lib/leveling-core.js). A run in
// progress survives a reload (localStorage), so a mistaken swipe does not lose it.
import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { accept, paceOf, fmtPace, fmtClock, splits, runActivity } from '../lib/run-track.js'
import { isoOf, bestEfforts } from '../lib/leveling-core.js'
import { MedalBanners, medalsIfSaved } from '../components/RunMedals.jsx'
import { RIVAL_COLORS } from '../components/RouteMap.jsx'
import { arenaOverview } from '../lib/arena-api.js'
import { decode } from '../lib/run-track.js'
import { lt } from '../lib/levelgym-text.js'
import { fmtNum } from '../lib/format.js'
import { Button } from '../components/ui.jsx'
import Icon from '../components/Icon.jsx'
import RouteMap from '../components/RouteMap.jsx'
import './Level.css'

const KEY = 'lg_run_v1'
const load = () => { try { return JSON.parse(localStorage.getItem(KEY)) || null } catch { return null } }
const keep = r => { try { if (r) localStorage.setItem(KEY, JSON.stringify(r)); else localStorage.removeItem(KEY) } catch { /* private mode */ } }
const fresh = () => ({ phase: 'idle', points: [], metres: 0, accum: 0, since: 0, startedAt: 0 })

function useWakeLock(on) {
  useEffect(() => {
    if (!on || !navigator.wakeLock) return
    let lock = null, gone = false
    const get = () => navigator.wakeLock.request('screen').then(l => { if (gone) l.release(); else lock = l }).catch(() => {})
    get()
    const vis = () => { if (document.visibilityState === 'visible') get() }
    document.addEventListener('visibilitychange', vis)
    return () => { gone = true; document.removeEventListener('visibilitychange', vis); lock?.release?.().catch(() => {}) }
  }, [on])
}

/** The running duels this run counts for: who, their colour on the map, km so far each. */
function DuelStrip({ duels, km }) {
  return <div className="lg-window duel-strip">
    <div className="lg-sys">{lt('Running duel')}</div>
    {duels.map(d => <div key={d.id} className="duel-row">
      <span className="duel-legend"><span><i style={{ background: '#39b8ff' }} />{lt('You')} {fmtNum(Math.round((d.mine + km) * 100) / 100)} km</span>
        <span><i style={{ background: d.color }} />{d.name} {fmtNum(d.theirs)} km</span></span>
    </div>)}
    <div className="small muted">{lt('Their routes are on the map in their colour.')}</div>
  </div>
}

export default function Run() {
  const nav = useNavigate()
  const update = useStore(s => s.update)
  const S = useStore(s => s.S)
  const [run, setRun] = useState(() => { const r = load(); return r && r.phase !== 'idle' ? r : fresh() })
  const [now, setNow] = useState(Date.now())
  const [gps, setGps] = useState({ state: 'wait', acc: null })
  const [title, setTitle] = useState('')
  // Running duels in progress: the rivals' routes go on the map, each in its colour.
  const user = useStore(s => s.user)
  const [duels, setDuels] = useState([])
  useEffect(() => {
    if (!user || user.guest) return
    let gone = false
    arenaOverview().then(o => {
      if (gone || !o?.challenges || !o.me) return
      const me = o.me.id
      const list = o.challenges.filter(c => c.kind === 'run' && c.status === 'active')
      setDuels(list.map((c, i) => {
        const them = c.by === me ? c.vs : c.by
        return { id: c.id, name: c.by === me ? c.vsName : c.byName, color: RIVAL_COLORS[i % RIVAL_COLORS.length], mine: c.scores?.[me] ?? 0, theirs: c.scores?.[them] ?? 0,
          lines: (c.routes?.[them] || []).map(r => ({ points: decode(r.route), color: RIVAL_COLORS[i % RIVAL_COLORS.length] })) }
      }))
    }).catch(() => {})
    return () => { gone = true }
  }, [user])
  const rivalLines = useMemo(() => duels.flatMap(d => d.lines), [duels])

  const runRef = useRef(run)
  runRef.current = run
  const set = next => { runRef.current = next; setRun(next); keep(next.phase === 'idle' ? null : next) }

  const tracking = run.phase === 'running'
  useWakeLock(run.phase === 'running' || run.phase === 'paused')

  // The GPS: watched from the first screen, so the fix is ready when Start is tapped.
  useEffect(() => {
    if (run.phase === 'done') return
    if (!window.isSecureContext) { setGps({ state: 'insecure' }); return }
    if (!navigator.geolocation) { setGps({ state: 'none' }); return }
    const id = navigator.geolocation.watchPosition(pos => {
      const fix = { lat: pos.coords.latitude, lng: pos.coords.longitude, acc: pos.coords.accuracy, t: pos.timestamp || Date.now() }
      setGps({ state: fix.acc <= 35 ? 'good' : 'weak', acc: Math.round(fix.acc), fix })
      const r = runRef.current
      if (r.phase !== 'running') return
      const last = r.points[r.points.length - 1]
      const { keep: ok, step } = accept(last, fix)
      if (!ok) return
      const m = r.metres + step
      set({ ...r, metres: m, points: [...r.points, { lat: fix.lat, lng: fix.lng, t: fix.t, acc: fix.acc, m }] })
    }, err => setGps({ state: err.code === 1 ? 'denied' : 'weak' }), { enableHighAccuracy: true, maximumAge: 0, timeout: 20000 })
    return () => navigator.geolocation.clearWatch(id)
  }, [run.phase === 'done'])

  useEffect(() => {
    if (!tracking) return
    const tm = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(tm)
  }, [tracking])

  const moving = run.accum + (run.phase === 'running' ? Math.max(0, now - run.since) : 0)
  const sec = moving / 1000
  const pace = paceOf(sec, run.metres)
  // The pace of the last ~400 m, what a runner looks at mid-run.
  const recent = useMemo(() => {
    const pts = run.points, last = pts[pts.length - 1]
    if (!last) return 0
    const from = [...pts].reverse().find(p => last.m - p.m >= 400) || pts[0]
    return paceOf((last.t - from.t) / 1000, last.m - from.m)
  }, [run.points])

  const start = () => {
    const t = Date.now()
    const first = gps.fix && gps.fix.acc <= 35 ? [{ lat: gps.fix.lat, lng: gps.fix.lng, t, acc: gps.fix.acc, m: 0 }] : []
    set({ phase: 'running', points: first, metres: 0, accum: 0, since: t, startedAt: t })
    setNow(t)
  }
  const pause = () => { const r = runRef.current; set({ ...r, phase: 'paused', accum: r.accum + (Date.now() - r.since) }) }
  const resume = () => { const r = runRef.current; set({ ...r, phase: 'running', since: Date.now() }); setNow(Date.now()) }
  const finish = () => {
    const r = runRef.current
    const accum = r.accum + (r.phase === 'running' ? Date.now() - r.since : 0)
    set({ ...r, phase: 'done', accum })
  }
  const discard = () => { set(fresh()); useUI.getState().toast(lt('Run discarded')) }
  const save = () => {
    const r = runRef.current
    if (r.metres < 50) { useUI.getState().toast(lt('Too short to save: run at least 50 m.')); return }
    const a = runActivity({ points: r.points, metres: r.metres, movingSec: r.accum / 1000, startedAt: r.startedAt, day: isoOf(r.startedAt), title: title.trim(), efforts: bestEfforts(r.points) })
    const id = 'lgrun-' + r.startedAt.toString(36)
    update(s => { s.activities = { ...(s.activities || {}), [id]: { ...a, _ts: Date.now() } } })
    set(fresh())
    useUI.getState().toast(lt('Run saved: {k} km', { k: fmtNum(a.km) }))
    nav('/level?tab=feed', { state: { justRan: Date.now() } })
  }

  const km = run.metres / 1000
  // The records this run sets, against the runs already saved (shown before it is saved).
  const doneMedals = useMemo(() => (run.phase === 'done' ? medalsIfSaved(S, bestEfforts(run.points)) : []), [run.phase, run.points, S])
  const gpsLine = {
    wait: lt('Looking for GPS…'), good: lt('GPS ready · ±{m} m', { m: gps.acc }), weak: lt('Weak GPS signal · ±{m} m. Go somewhere open.', { m: gps.acc ?? '?' }),
    denied: lt('Location is blocked. Allow it for this site in the browser settings.'), none: lt('This browser has no GPS.'),
    insecure: lt('The GPS needs a secure (https) address.'),
  }[gps.state]
  const tiles = (
    <div className="run-nums">
      <div className="run-big"><b>{fmtNum(Math.round(km * 100) / 100)}</b><span>km</span></div>
      <div><b>{fmtClock(sec)}</b><span>{lt('Time')}</span></div>
      <div><b>{fmtPace(run.phase === 'running' ? recent || pace : pace)}</b><span>{run.phase === 'running' ? lt('Pace now') : lt('Avg pace')}</span></div>
    </div>
  )

  return <div className="lg-page run-page">
    <div className="hdr"><button className="iconbtn" data-back="/level" onClick={() => nav('/level')} aria-label={lt('LevelGym')}><Icon name="chevronLeft" /></button>
      <div style={{ flex: 1, marginInlineStart: 12 }}><h1>{lt('Run')}</h1></div></div>

    {run.phase === 'idle' && <div className="lg-window">
      <div className="lg-sys">{lt('Run')}</div>
      <p>{lt('Your route on the map, distance, time and pace, live. Every km gives XP and counts for the daily quest and the Arena.')}</p>
      <p className="small muted">{lt('Keep the screen on and this page open while you run: in the browser the GPS stops when the phone locks.')}</p>
      <div className={'run-gps ' + gps.state}><Icon name={gps.state === 'good' ? 'check' : 'bolt'} /> {gpsLine}</div>
      {duels.length > 0 && <DuelStrip duels={duels} km={0} />}
      {gps.fix && <RouteMap points={[gps.fix]} others={rivalLines} live height={200} />}
      <Button variant="primary" icon="play" onClick={start} disabled={!(gps.state === 'good' || gps.state === 'weak')} className="run-go">{lt('Start run')}</Button>
    </div>}

    {(run.phase === 'running' || run.phase === 'paused') && <>
      <div className="lg-window run-live">
        {tiles}
        <div className={'run-gps ' + gps.state}>{run.phase === 'paused' ? lt('Paused') : gpsLine}</div>
      </div>
      {duels.length > 0 && <DuelStrip duels={duels} km={run.metres / 1000} />}
      <div className="lg-window run-map-wrap"><RouteMap points={run.points.length ? run.points : gps.fix ? [gps.fix] : []} others={rivalLines} live height={300} /></div>
      <div className="run-controls">
        {run.phase === 'running'
          ? <Button variant="tinted" icon="pause" onClick={pause}>{lt('Pause')}</Button>
          : <Button variant="primary" icon="play" onClick={resume}>{lt('Resume')}</Button>}
        <Button variant="danger" icon="stop" onClick={finish}>{lt('Finish')}</Button>
      </div>
    </>}

    {run.phase === 'done' && <>
      <div className="lg-window">
        <div className="lg-sys">{lt('Run summary')}</div>
        <MedalBanners medals={doneMedals} />
        {tiles}
        {run.points.length > 1 && <RouteMap points={run.points} height={260} />}
        {splits(run.points).length > 0 && <>
          <div className="lg-label">{lt('Splits')}</div>
          <ol className="run-splits">{splits(run.points).map(s => <li key={s.km}><span>km {s.km}</span><b>{fmtPace(s.sec)}</b></li>)}</ol>
        </>}
        <div className="lg-label">{lt('Name (optional)')}</div>
        <input className="lg-select" value={title} maxLength={80} onChange={e => setTitle(e.target.value)} placeholder={lt('Morning run')} />
      </div>
      <div className="run-controls">
        <Button variant="primary" icon="check" onClick={save}>{lt('Save run')}</Button>
        <Button onClick={discard}>{lt('Discard')}</Button>
      </div>
    </>}
  </div>
}
