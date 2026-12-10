// LevelGym: the activity tracker. A run, a walk or a ride by GPS, or a treadmill run timed with
// the distance typed at the end. GPS works while the screen is on: a Wake Lock keeps it on, and
// Pocket mode blacks the screen out (screen still on, GPS still running) for the pocket. When the
// phone turns the screen off anyway, the GPS stops: the stretch after it is drawn apart, the gap
// as a dashed line (lib/run-track.js), never as a road you ran. Saved in S.activities, where a
// run counts for XP, the daily quest, records and the Arena (lib/leveling-core.js). An activity
// in progress survives a reload (localStorage).
import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { accept, paceOf, fmtPace, fmtClock, splits, runActivity, decode, MAX_SPEED_BY, GAP_SEC } from '../lib/run-track.js'
import { isoOf, bestEfforts, effortsOf } from '../lib/leveling-core.js'
import { MedalBanners, medalsIfSaved } from '../components/RunMedals.jsx'
import { RIVAL_COLORS } from '../components/RouteMap.jsx'
import { arenaOverview } from '../lib/arena-api.js'
import { lt } from '../lib/levelgym-text.js'
import { fmtNum } from '../lib/format.js'
import { Button } from '../components/ui.jsx'
import Icon from '../components/Icon.jsx'
import RouteMap from '../components/RouteMap.jsx'
import './Level.css'

// What can be tracked. sport is what is saved; a treadmill run is a run, indoors, with no GPS.
export const MODES = {
  run: { sport: 'run', gps: true, emoji: '🏃', title: 'Run', saved: 'Run saved: {k} km', placeholder: 'Morning run' },
  walk: { sport: 'walk', gps: true, emoji: '🚶', title: 'Walk', saved: 'Walk saved: {k} km', placeholder: 'Afternoon walk' },
  ride: { sport: 'ride', gps: true, emoji: '🚴', title: 'Ride', saved: 'Ride saved: {k} km', placeholder: 'Bike ride', speed: true },
  treadmill: { sport: 'run', gps: false, indoor: true, emoji: '🏃‍♂️', title: 'Treadmill', saved: 'Run saved: {k} km', placeholder: 'Treadmill' },
}
const MODE_KEY = 'lg_run_mode'
const KEY = 'lg_run_v1'
const load = () => { try { return JSON.parse(localStorage.getItem(KEY)) || null } catch { return null } }
const keep = r => { try { if (r) localStorage.setItem(KEY, JSON.stringify(r)); else localStorage.removeItem(KEY) } catch { /* private mode */ } }
const lastMode = () => { try { const m = localStorage.getItem(MODE_KEY); return MODES[m] ? m : 'run' } catch { return 'run' } }
const fresh = () => ({ phase: 'idle', points: [], metres: 0, accum: 0, since: 0, startedAt: 0, gaps: 0, gapSec: 0 })
const kmh = (m, sec) => (sec > 0 ? (m / sec) * 3.6 : 0)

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

/** Pocket mode: a black screen with the numbers, the screen (and so the GPS) still on. Hold to leave. */
function Pocket({ km, time, third, thirdLabel, onExit }) {
  const [hold, setHold] = useState(false)
  const tm = useRef(null)
  const down = () => { setHold(true); tm.current = setTimeout(() => { setHold(false); onExit() }, 1000) }
  const up = () => { setHold(false); clearTimeout(tm.current) }
  useEffect(() => () => clearTimeout(tm.current), [])
  return <div className="pocket" role="dialog" aria-label={lt('Pocket mode')} onPointerDown={down} onPointerUp={up} onPointerCancel={up} onPointerLeave={up}>
    <div className="pocket-num"><b>{km}</b><span>km</span></div>
    <div className="pocket-num small"><b>{time}</b><span>{lt('Time')}</span></div>
    <div className="pocket-num small"><b>{third}</b><span>{thirdLabel}</span></div>
    <div className={'pocket-hint' + (hold ? ' holding' : '')}>{lt('Hold anywhere for 1 second to leave')}</div>
  </div>
}

export default function Run() {
  const nav = useNavigate()
  const update = useStore(s => s.update)
  const S = useStore(s => s.S)
  const [run, setRun] = useState(() => { const r = load(); return r && r.phase !== 'idle' ? r : fresh() })
  const [modeKey, setModeKey] = useState(() => (run.mode && MODES[run.mode] ? run.mode : lastMode()))
  const mode = MODES[modeKey]
  const [now, setNow] = useState(Date.now())
  const [gps, setGps] = useState({ state: 'wait', acc: null })
  const [title, setTitle] = useState('')
  const [typedKm, setTypedKm] = useState('')
  const [pocket, setPocket] = useState(false)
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
  const rivalLines = useMemo(() => (mode.sport === 'run' ? duels.flatMap(d => d.lines) : []), [duels, mode.sport])

  const runRef = useRef(run)
  runRef.current = run
  const set = next => { runRef.current = next; setRun(next); keep(next.phase === 'idle' ? null : next) }
  const pick = k => { setModeKey(k); try { localStorage.setItem(MODE_KEY, k) } catch { /* private mode */ } }

  const tracking = run.phase === 'running'
  useWakeLock(run.phase === 'running' || run.phase === 'paused')

  // The GPS: watched from the first screen, so the fix is ready when Start is tapped. Not for the treadmill.
  useEffect(() => {
    if (run.phase === 'done' || !mode.gps) return
    if (!window.isSecureContext) { setGps({ state: 'insecure' }); return }
    if (!navigator.geolocation) { setGps({ state: 'none' }); return }
    const id = navigator.geolocation.watchPosition(pos => {
      const fix = { lat: pos.coords.latitude, lng: pos.coords.longitude, acc: pos.coords.accuracy, t: pos.timestamp || Date.now() }
      setGps({ state: fix.acc <= 35 ? 'good' : 'weak', acc: Math.round(fix.acc), fix })
      const r = runRef.current
      if (r.phase !== 'running') return
      const last = r.points[r.points.length - 1]
      const { keep: ok, step, gap } = accept(last, fix, MAX_SPEED_BY[mode.sport])
      if (!ok) return
      const m = r.metres + step
      const point = { lat: fix.lat, lng: fix.lng, t: fix.t, acc: fix.acc, m, ...(gap ? { gap: true } : {}) }
      set({ ...r, metres: m, points: [...r.points, point], ...(gap ? { gaps: (r.gaps || 0) + 1, gapSec: (r.gapSec || 0) + Math.round((fix.t - last.t) / 1000) } : {}) })
      if (gap) useUI.getState().toast(lt('The GPS was off for {m} min (screen off). That stretch shows dashed on the map.', { m: Math.max(1, Math.round((fix.t - last.t) / 60000)) }))
    }, err => setGps({ state: err.code === 1 ? 'denied' : 'weak' }), { enableHighAccuracy: true, maximumAge: 0, timeout: 20000 })
    return () => navigator.geolocation.clearWatch(id)
  }, [run.phase === 'done', mode.gps, mode.sport])

  useEffect(() => {
    if (!tracking) return
    const tm = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(tm)
  }, [tracking])

  const moving = run.accum + (run.phase === 'running' ? Math.max(0, now - run.since) : 0)
  const sec = moving / 1000
  const metres = mode.gps ? run.metres : run.phase === 'done' ? (Number(String(typedKm).replace(',', '.')) || 0) * 1000 : 0
  const pace = paceOf(sec, metres)
  // The pace of the last ~400 m, what a runner looks at mid-run (never across a GPS gap).
  const recent = useMemo(() => {
    const pts = run.points, last = pts[pts.length - 1]
    if (!last) return 0
    let from = pts[0]
    for (let i = pts.length - 1; i >= 0; i--) { from = pts[i]; if (pts[i].gap || last.m - pts[i].m >= 400) break }
    return paceOf((last.t - from.t) / 1000, last.m - from.m)
  }, [run.points])

  const start = () => {
    const t = Date.now()
    const first = mode.gps && gps.fix && gps.fix.acc <= 35 ? [{ lat: gps.fix.lat, lng: gps.fix.lng, t, acc: gps.fix.acc, m: 0 }] : []
    set({ ...fresh(), mode: modeKey, phase: 'running', points: first, since: t, startedAt: t })
    setNow(t)
  }
  const pause = () => { const r = runRef.current; set({ ...r, phase: 'paused', accum: r.accum + (Date.now() - r.since) }) }
  const resume = () => { const r = runRef.current; set({ ...r, phase: 'running', since: Date.now() }); setNow(Date.now()) }
  const finish = () => {
    const r = runRef.current
    const accum = r.accum + (r.phase === 'running' ? Date.now() - r.since : 0)
    setPocket(false)
    set({ ...r, phase: 'done', accum })
  }
  const discard = () => { set(fresh()); setTypedKm(''); useUI.getState().toast(lt('Discarded')) }
  const save = () => {
    const r = runRef.current
    if (mode.gps && r.metres < 50) { useUI.getState().toast(lt('Too short to save: at least 50 m.')); return }
    if (!mode.gps && !(metres >= 10 && metres <= 100000)) { useUI.getState().toast(lt('Type the distance the treadmill shows.')); return }
    // Faster than 2:30 per km is beyond any treadmill runner: a typo, not a record.
    if (!mode.gps && metres / Math.max(1, r.accum / 1000) > 1000 / 150) { useUI.getState().toast(lt('That distance is too far for the time: check the number.')); return }
    const a = runActivity({
      points: mode.gps ? r.points : [], metres: mode.gps ? r.metres : metres, movingSec: r.accum / 1000, startedAt: r.startedAt, day: isoOf(r.startedAt),
      title: title.trim() || (mode.indoor ? lt('Treadmill') : ''), efforts: mode.gps && mode.sport === 'run' ? bestEfforts(r.points) : undefined,
      sport: mode.sport, indoor: !!mode.indoor,
    })
    const id = 'lgrun-' + r.startedAt.toString(36)
    update(s => { s.activities = { ...(s.activities || {}), [id]: { ...a, _ts: Date.now() } } })
    set(fresh())
    setTypedKm('')
    useUI.getState().toast(lt(mode.saved, { k: fmtNum(a.km) }))
    nav('/level?tab=feed', { state: { justRan: Date.now() } })
  }

  const km = metres / 1000
  // The records this run sets, against the runs already saved (shown before it is saved). Runs only.
  const doneMedals = useMemo(() => {
    if (run.phase !== 'done' || mode.sport !== 'run') return []
    const ef = mode.gps ? bestEfforts(run.points) : effortsOf({ sport: 'run', km, sec, efforts: {} })
    return medalsIfSaved(S, ef)
  }, [run.phase, run.points, S, mode, km, sec])
  const gpsLine = {
    wait: lt('Looking for GPS…'), good: lt('GPS ready · ±{m} m', { m: gps.acc }), weak: lt('Weak GPS signal · ±{m} m. Go somewhere open.', { m: gps.acc ?? '?' }),
    denied: lt('Location is blocked. Allow it for this site in the browser settings.'), none: lt('This browser has no GPS.'),
    insecure: lt('The GPS needs a secure (https) address.'),
  }[gps.state]
  const third = mode.speed ? fmtNum(Math.round(kmh(metres, sec) * 10) / 10) : fmtPace(run.phase === 'running' && mode.gps ? recent || pace : pace)
  const thirdLabel = mode.speed ? 'km/h' : run.phase === 'running' && mode.gps ? lt('Pace now') : lt('Avg pace')
  const tiles = (
    <div className="run-nums">
      {mode.gps || run.phase === 'done'
        ? <div className="run-big"><b>{fmtNum(Math.round(km * 100) / 100)}</b><span>km</span></div>
        : <div className="run-big"><b>{fmtClock(sec)}</b><span>{lt('Time')}</span></div>}
      {(mode.gps || run.phase === 'done') && <div><b>{fmtClock(sec)}</b><span>{lt('Time')}</span></div>}
      {(mode.gps || run.phase === 'done') && <div><b>{third}</b><span>{thirdLabel}</span></div>}
    </div>
  )
  const canStart = !mode.gps || gps.state === 'good' || gps.state === 'weak'

  return <div className="lg-page run-page">
    <div className="hdr"><button className="iconbtn" data-back="/level" onClick={() => nav('/level')} aria-label={lt('LevelGym')}><Icon name="chevronLeft" /></button>
      <div style={{ flex: 1, marginInlineStart: 12 }}><h1>{mode.emoji} {lt(mode.title)}</h1></div></div>

    {run.phase === 'idle' && <div className="lg-window">
      <div className="run-modes" role="radiogroup" aria-label={lt('Activity')}>
        {Object.entries(MODES).map(([k, m]) => <button key={k} type="button" role="radio" aria-checked={k === modeKey}
          className={'run-mode' + (k === modeKey ? ' on' : '')} onClick={() => pick(k)}><span aria-hidden="true">{m.emoji}</span>{lt(m.title)}</button>)}
      </div>
      {mode.gps ? <>
        <p>{lt('Your route on the map, distance, time and pace, live. Every km gives XP.')}</p>
        <p className="small muted">{lt('In the browser the phone stops the GPS when the screen goes off. Keep the page open; for the pocket, use Pocket mode: a black screen that keeps the GPS going.')}</p>
        <div className={'run-gps ' + gps.state}><Icon name={gps.state === 'good' ? 'check' : 'bolt'} /> {gpsLine}</div>
        {mode.sport === 'run' && duels.length > 0 && <DuelStrip duels={duels} km={0} />}
        {gps.fix && <RouteMap points={[gps.fix]} others={rivalLines} live height={200} />}
      </> : <>
        <p>{lt('No GPS on a treadmill: the app times you, and at the end you type the distance the treadmill shows. It counts as a run, for XP, quests, records and the Arena.')}</p>
      </>}
      <Button variant="primary" icon="play" onClick={start} disabled={!canStart} className="run-go">{lt('Start')} · {lt(mode.title)}</Button>
    </div>}

    {(run.phase === 'running' || run.phase === 'paused') && <>
      <div className="lg-window run-live">
        {tiles}
        {mode.gps && <div className={'run-gps ' + gps.state}>{run.phase === 'paused' ? lt('Paused') : gpsLine}</div>}
        {!mode.gps && <div className="run-gps">{run.phase === 'paused' ? lt('Paused') : lt('Running on the treadmill. Finish to type the distance.')}</div>}
        {run.gaps > 0 && <div className="run-gps weak">{lt('GPS off for {m} min while the screen was off', { m: Math.max(1, Math.round(run.gapSec / 60)) })}</div>}
      </div>
      {mode.sport === 'run' && duels.length > 0 && <DuelStrip duels={duels} km={km} />}
      {mode.gps && <div className="lg-window run-map-wrap"><RouteMap points={run.points.length ? run.points : gps.fix ? [gps.fix] : []} others={rivalLines} live height={300} /></div>}
      <div className="run-controls">
        {run.phase === 'running'
          ? <Button variant="tinted" icon="pause" onClick={pause}>{lt('Pause')}</Button>
          : <Button variant="primary" icon="play" onClick={resume}>{lt('Resume')}</Button>}
        <Button variant="danger" icon="stop" onClick={finish}>{lt('Finish')}</Button>
      </div>
      {run.phase === 'running' && <div className="run-controls"><Button onClick={() => setPocket(true)}>🌙 {lt('Pocket mode')}</Button></div>}
      {pocket && <Pocket km={mode.gps ? fmtNum(Math.round(km * 100) / 100) : '–'} time={fmtClock(sec)} third={mode.gps ? third : '–'} thirdLabel={thirdLabel} onExit={() => setPocket(false)} />}
    </>}

    {run.phase === 'done' && <>
      <div className="lg-window">
        <div className="lg-sys">{lt('Summary')} · {lt(mode.title)}</div>
        {!mode.gps && <>
          <div className="lg-label">{lt('Distance on the treadmill (km)')}</div>
          <input className="lg-select run-km" inputMode="decimal" autoFocus value={typedKm} onChange={e => setTypedKm(e.target.value.replace(/[^0-9.,]/g, '').slice(0, 6))} placeholder="5,0" />
        </>}
        <MedalBanners medals={doneMedals} />
        {tiles}
        {run.gaps > 0 && <p className="small muted">{lt('The dashed line is where the GPS was off (screen off): counted as a straight line, the least you covered.')}</p>}
        {mode.gps && run.points.length > 1 && <RouteMap points={run.points} height={260} />}
        {mode.gps && !mode.speed && splits(run.points).length > 0 && <>
          <div className="lg-label">{lt('Splits')}</div>
          <ol className="run-splits">{splits(run.points).map(s => <li key={s.km}><span>km {s.km}</span><b>{fmtPace(s.sec)}</b></li>)}</ol>
        </>}
        <div className="lg-label">{lt('Name (optional)')}</div>
        <input className="lg-select" value={title} maxLength={80} onChange={e => setTitle(e.target.value)} placeholder={lt(mode.placeholder)} />
      </div>
      <div className="run-controls">
        <Button variant="primary" icon="check" onClick={save}>{lt('Save')}</Button>
        <Button onClick={discard}>{lt('Discard')}</Button>
      </div>
    </>}
  </div>
}
