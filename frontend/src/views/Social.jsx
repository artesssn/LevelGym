// LevelGym social: the feed (what you and the people you follow trained and ran), finding people,
// and a player's profile. Data from the server (api/arena/social.js); exercise names come from
// the app's own catalogue, the server only knows ids.
import { useCallback, useEffect, useState } from 'react'
import { useLocation, useNavigate, useParams } from 'react-router-dom'
import { useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { socialFeed, socialPeople, socialProfile, socialFollow } from '../lib/arena-api.js'
import { lt, ltDays } from '../lib/levelgym-text.js'
import { decode, fmtPace, fmtClock } from '../lib/run-track.js'
import { exerciseNameFor } from '../lib/i18n.js'
import { exOr } from '../lib/exercises.js'
import { fmtNum, fmtDate, todayISO } from '../lib/format.js'
import { Button, SearchField } from '../components/ui.jsx'
import Icon from '../components/Icon.jsx'
import RouteMap from '../components/RouteMap.jsx'
import { RankBadge, Bar } from '../components/LevelCard.jsx'
import { MedalChips, ProfileRecords } from '../components/RunMedals.jsx'

// What a tracked card is: a run (outdoors or on the treadmill), a walk or a ride.
const kindOf = it => (it.sport === 'walk' ? { emoji: '🚶', name: 'Walk', tag: 'Walk' }
  : it.sport === 'ride' ? { emoji: '🚴', name: 'Ride', tag: 'Ride' }
  : it.indoor ? { emoji: '🏃‍♂️', name: 'Treadmill', tag: 'Treadmill' } : { emoji: '🏃', name: 'Run', tag: null })
const exName = e => e.name || (e.id ? exerciseNameFor(exOr(e.id)) : '')
function when(d) {
  const t = todayISO()
  if (d === t) return lt('Today')
  const y = new Date(t + 'T12:00:00'); y.setDate(y.getDate() - 1)
  if (d === `${y.getFullYear()}-${String(y.getMonth() + 1).padStart(2, '0')}-${String(y.getDate()).padStart(2, '0')}`) return lt('Yesterday')
  try { return fmtDate(d) } catch { return d }
}

export function useSignedIn() {
  const user = useStore(s => s.user)
  const isGuest = useStore(s => s.isGuest())
  return !!user && !isGuest && !user.guest
}

export function NeedsServer() {
  return <div className="lg-window"><p><b>{lt('The Arena needs an account on a LevelGym server.')}</b></p>
    <p className="small muted">{lt('Sign in on a server to follow people and see their workouts. On a phone on its own, your Status still works.')}</p></div>
}

function FollowButton({ p, onChange, size = 'sm' }) {
  const [busy, setBusy] = useState(false)
  const toggle = async e => {
    e.stopPropagation()
    setBusy(true)
    try { onChange(await socialFollow(p.id, !p.following)) } catch (err) { useUI.getState().toast(err.message) } finally { setBusy(false) }
  }
  return <Button size={size} variant={p.following ? 'plain' : 'primary'} disabled={busy} onClick={toggle}>
    {p.following ? (p.friend ? lt('Friends') : lt('Following')) : p.followsMe ? lt('Follow back') : lt('Follow')}
  </Button>
}

function Who({ by, at, d, onOpen }) {
  return <button type="button" className="sc-who" onClick={onOpen}>
    <RankBadge rank={by.rank} size="sm" />
    <span className="sc-who-main"><b>{by.name}</b><span className="small muted">{lt('Level {n}', { n: by.level })} · {when(d)}{at ? ' · ' + new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : ''}</span></span>
  </button>
}

export function ItemCard({ it, by, onOpenProfile }) {
  if (it.type === 'run') {
    const pts = decode(it.route || '')
    return <article className="lg-window sc-card">
      {by && <Who by={by} at={it.at} d={it.d} onOpen={() => onOpenProfile?.(by.id)} />}
      <div className="sc-title"><span aria-hidden="true">{kindOf(it).emoji}</span> {it.title || lt(kindOf(it).name)}{it.title && kindOf(it).tag && it.title !== lt(kindOf(it).name) ? <span className="sc-tag">{lt(kindOf(it).tag)}</span> : null}</div>
      <div className="sc-nums">
        <div><span>{lt('Distance')}</span><b>{fmtNum(it.km)} km</b></div>
        <div><span>{lt('Time')}</span><b>{fmtClock(it.sec || it.min * 60)}</b></div>
        {it.sport === 'ride'
          ? <div><span>{lt('Avg speed')}</span><b>{fmtNum(Math.round((it.km / ((it.sec || it.min * 60) / 3600)) * 10) / 10)} km/h</b></div>
          : <div><span>{lt('Avg pace')}</span><b>{fmtPace(it.pace)} /km</b></div>}
      </div>
      <MedalChips medals={it.medals} />
      {pts.length > 1 && <RouteMap points={pts} interactive={false} height={190} />}
    </article>
  }
  return <article className="lg-window sc-card">
    {by && <Who by={by} at={it.at} d={it.d} onOpen={() => onOpenProfile?.(by.id)} />}
    <div className="sc-title"><Icon name="dumbbell" /> {it.title || lt('Workout')}</div>
    <div className="sc-nums">
      {it.min > 0 && <div><span>{lt('Time')}</span><b>{fmtClock(it.min * 60)}</b></div>}
      <div><span>{lt('Volume')}</span><b>{fmtNum(it.volume)} kg</b></div>
      <div><span>{lt('Sets')}</span><b>{it.sets}</b></div>
    </div>
    <ul className="sc-ex">
      {it.exercises.map((e, i) => <li key={i}><span className="sc-ex-n">{e.sets}×</span><span className="sc-ex-name">{exName(e)}</span>
        {e.best && <span className="sc-ex-best">{e.best.kg > 0 ? `${fmtNum(e.best.kg)} kg × ${e.best.r}` : `${e.best.r} reps`}</span>}</li>)}
      {it.more > 0 && <li className="muted small">+{it.more}</li>}
    </ul>
  </article>
}

/* ---------- the feed tab ---------- */

function People({ onOpen }) {
  const [q, setQ] = useState('')
  const [list, setList] = useState(null)
  useEffect(() => {
    let gone = false
    const tm = setTimeout(() => socialPeople(q).then(r => { if (!gone) setList(r.people) }).catch(() => { if (!gone) setList([]) }), 250)
    return () => { gone = true; clearTimeout(tm) }
  }, [q])
  const change = r => setList(l => l.map(p => (p.id === r.id ? { ...p, ...r } : p)))
  return <div className="lg-window">
    <div className="lg-sys">{lt('Find people')}</div>
    <SearchField value={q} onChange={e => setQ(e.target.value)} onClear={() => setQ('')} placeholder={lt('Search by name')} />
    {list && list.length === 0 && <p className="small muted">{q ? lt('Nobody by that name.') : lt('Nobody else here yet. Invite friends to this server.')}</p>}
    <ul className="sc-people">
      {(list || []).map(p => <li key={p.id} onClick={() => onOpen(p.id)}>
        <RankBadge rank={p.rank} size="sm" />
        <div className="sc-p-main"><b>{p.name}</b><span className="small muted">{lt('Level {n}', { n: p.level })}{p.followsMe && !p.following ? ' · ' + lt('Follows you') : ''}</span></div>
        <FollowButton p={p} onChange={change} />
      </li>)}
    </ul>
  </div>
}

export function Feed() {
  const nav = useNavigate()
  const signed = useSignedIn()
  const [data, setData] = useState(null)
  const [err, setErr] = useState(false)
  const [find, setFind] = useState(false)
  const [shown, setShown] = useState(15)
  const load = useCallback(() => { setErr(false); socialFeed().then(setData).catch(() => setErr(true)) }, [])
  useEffect(() => { if (signed) load() }, [signed, load])
  // Straight from saving a run: it reaches the server a moment after this page asks, so ask again.
  const justRan = useLocation().state?.justRan
  useEffect(() => {
    if (!signed || !justRan) return
    const tms = [2500, 6000].map(ms => setTimeout(load, ms))
    return () => tms.forEach(clearTimeout)
  }, [signed, justRan, load])
  const open = id => nav('/level/u/' + id)
  if (!signed) return <NeedsServer />
  return <>
    <div className="sc-actions">
      <Button variant="primary" icon="play" onClick={() => nav('/run')}>{lt('Start run')}</Button>
      <Button variant="tinted" icon="person" onClick={() => setFind(f => !f)}>{find ? lt('Close') : lt('Find people')}</Button>
    </div>
    {find && <People onOpen={open} />}
    {err && <div className="lg-window"><p>{lt('Could not reach the Arena.')}</p><Button onClick={load}>{lt('Try again')}</Button></div>}
    {!data && !err && <div className="lg-window"><div className="lg-loading" /></div>}
    {data && data.following === 0 && !find && <div className="lg-window">
      <p><b>{lt('Follow people to see their workouts and runs here.')}</b></p>
      <Button variant="tinted" icon="person" onClick={() => setFind(true)}>{lt('Find people')}</Button>
    </div>}
    {data && data.items.length === 0 && data.following > 0 && <div className="lg-window"><p className="small muted">{lt('Nothing in the last 30 days yet.')}</p></div>}
    {data && data.items.slice(0, shown).map(it => <ItemCard key={it.by.id + it.type + it.id} it={it} by={it.by} onOpenProfile={open} />)}
    {data && data.items.length > shown && <div className="sc-actions"><Button onClick={() => setShown(n => n + 15)}>{lt('Show more')}</Button></div>}
  </>
}

/* ---------- a profile ---------- */

export default function Profile() {
  const nav = useNavigate()
  const { id } = useParams()
  const signed = useSignedIn()
  const [p, setP] = useState(null)
  const [err, setErr] = useState(null)
  useEffect(() => {
    if (!signed) return
    setP(null); setErr(null)
    socialProfile(id).then(setP).catch(e => setErr(e?.status === 404 ? 'gone' : 'net'))
  }, [id, signed])
  return <div className="lg-page">
    <div className="hdr"><button className="iconbtn" data-back="/level" onClick={() => nav(-1)} aria-label={lt('Back')}><Icon name="chevronLeft" /></button>
      <div style={{ flex: 1, marginInlineStart: 12 }}><h1>{p ? p.name : lt('Profile')}</h1></div></div>
    {!signed ? <NeedsServer />
      : err ? <div className="lg-window"><p>{err === 'gone' ? lt('This player is not on LevelGym.') : lt('Could not reach the Arena.')}</p></div>
      : !p ? <div className="lg-window"><div className="lg-loading" /></div>
      : <>
        <div className="lg-window">
          <div className="lg-head">
            <RankBadge rank={p.rank} size="lg" />
            <div className="lg-head-main">
              <div className="lg-level">{lt('Level {n}', { n: p.level })}</div>
              <Bar value={p.into} max={p.next} />
              <div className="sc-counts">
                <span><b>{p.followers}</b> {lt('followers')}</span>
                <span><b>{p.followingCount}</b> {lt('following')}</span>
                {p.rating != null && <span><b>{p.rating}</b> {lt('Rating')}</span>}
              </div>
            </div>
          </div>
          {!p.me && <div className="sc-actions" style={{ margin: '12px 0 0' }}>
            <FollowButton p={p} size={undefined} onChange={r => setP(x => ({ ...x, ...r, followers: x.followers + (r.following ? 1 : -1) }))} />
            <Button variant="tinted" icon="bolt" onClick={() => nav('/level?tab=arena&vs=' + encodeURIComponent(p.id))}>{lt('Challenge')}</Button>
          </div>}
          <div className="lg-tiles">
            <div><span>{lt('Workouts')}</span><b>{p.totals.workouts}</b></div>
            <div><span>{lt('Runs')}</span><b>{p.totals.runs} · {fmtNum(p.totals.km)} km</b></div>
            <div><span>{lt('Streak')}</span><b>{ltDays(p.streak)}</b></div>
            {p.record && <div><span>{lt('Record')}</span><b>{lt('{w}W {l}L {d}D', p.record)}</b></div>}
          </div>
        </div>
        <div className="lg-window">
          <div className="lg-sys">{lt('Attributes')}</div>
          <div className="sc-stats">
            {[['str', 'Strength'], ['end', 'Endurance'], ['agi', 'Agility'], ['vit', 'Vitality']].map(([k, n]) => <div key={k}><span>{lt(n)}</span><b>{p.stats[k]}</b></div>)}
          </div>
        </div>
        <ProfileRecords records={p.runRecords} />
        {p.items.length === 0 && <div className="lg-window"><p className="small muted">{lt('No workouts or runs yet.')}</p></div>}
        {p.items.map(it => <ItemCard key={it.type + it.id} it={it} />)}
      </>}
  </div>
}
