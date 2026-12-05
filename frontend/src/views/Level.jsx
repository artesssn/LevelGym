// LevelGym: the Status window (level, rank, attributes, the daily quest and the penalty quest)
// and the Arena (PvP between the players of this server). The numbers all come from
// lib/leveling-core.js, replayed from the workouts; the Arena's from the server (api/arena).
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { computeLevel, RANKS, RANK_FLOOR, QUEST_SETS, levelGymOn, isoOf } from '../lib/leveling-core.js'
import { lt, ltDays } from '../lib/levelgym-text.js'
import { arenaOverview, arenaChallenge, arenaRespond, loggedExercises } from '../lib/arena-api.js'
import { exerciseNameFor } from '../lib/i18n.js'
import { exOr } from '../lib/exercises.js'
import { fmtNum, fmtDate } from '../lib/format.js'
import { Button, Segmented } from '../components/ui.jsx'
import Icon from '../components/Icon.jsx'
import { RankBadge, Bar } from '../components/LevelCard.jsx'
import { Feed } from './Social.jsx'
import { RunRecordsCard, AchievementsCard } from '../components/RunMedals.jsx'
import RouteMap, { MY_COLOR, RIVAL_COLORS } from '../components/RouteMap.jsx'
import { decode } from '../lib/run-track.js'

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const ORDER = [1, 2, 3, 4, 5, 6, 0]
const tz = () => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || undefined } catch { return undefined } }
const dayLabel = iso => { try { return fmtDate(iso) } catch { return iso } }

export const KIND = {
  volume: { title: 'Volume', desc: 'Most weight lifted, relative to body weight', unit: '× body weight', icon: 'dumbbell' },
  strength: { title: 'Strength', desc: 'Best estimated 1RM in one exercise', unit: 'kg', icon: 'trophy' },
  frequency: { title: 'Frequency', desc: 'Most days trained', unit: 'days', icon: 'calendar' },
  xp: { title: 'XP race', desc: 'Most XP earned', unit: 'XP', icon: 'bolt' },
  run: { title: 'Running', desc: 'Most kilometres run', unit: 'km', icon: 'flame' },
}

/* ---------- Status ---------- */

function DayPicker({ days, onChange }) {
  return <div className="lg-days" role="group" aria-label={lt('Quest days')}>
    {ORDER.map(d => {
      const on = days.includes(d)
      return <button key={d} type="button" className={'lg-day' + (on ? ' on' : '')} aria-pressed={on}
        onClick={() => onChange(on ? days.filter(x => x !== d) : [...days, d].sort())}>{lt(WEEKDAYS[d])}</button>
    })}
  </div>
}

function Intro({ S, update }) {
  const L = useMemo(() => computeLevel(S), [S])
  const [days, setDays] = useState(L.days)
  const start = () => {
    if (!days.length) return
    update(s => { s.levelGym = { start: isoOf(Date.now()), days, tz: tz(), _ts: Date.now() } })
  }
  return <div className="lg-window lg-intro">
    <div className="lg-sys">LEVELGYM</div>
    <h2>{lt('Wake up your Status')}</h2>
    <p>{lt('Every set and every run gives XP. Level up, climb from rank E to S, and take on other players in the Arena.')}</p>
    <p>{lt('On quest days there is a daily quest. Miss it and a penalty quest opens: until you clear it, you earn no XP.')}</p>
    <p className="muted">{lt('Your past workouts count: you start at the level they earned. Quests only count from today.')}</p>
    <div className="lg-label">{lt('Quest days')}</div>
    <DayPicker days={days} onChange={setDays} />
    <p className="small muted">{lt('On a server, your name, level, rank, Arena record, workouts and runs (with the route map) are visible to the other players of that server.')}</p>
    <Button variant="primary" icon="bolt" onClick={start} disabled={!days.length}>{days.length ? lt('Start LevelGym') : lt('Pick at least one day')}</Button>
  </div>
}

function QuestCard({ L }) {
  if (L.penalty) {
    const n = L.penalty.need, h = L.penalty.have
    return <div className="lg-window lg-penalty" role="status">
      <div className="lg-sys"><Icon name="flame" /> {lt('Penalty quest')}</div>
      <p>{lt('You missed the quest on {d}. Until you clear this, the XP you earn is lost.', { d: dayLabel(L.penalty.from) })}</p>
      <div className="lg-quest-line">{lt('Finish {s} work sets or run {k} km', { s: n.sets, k: fmtNum(n.km) })}</div>
      <Bar value={Math.max(h.sets / n.sets, h.km / n.km)} max={1} tone="danger" />
      <div className="small muted">{lt('{h} of {s} sets · {k} of {km} km', { h: h.sets, s: n.sets, k: fmtNum(h.km), km: fmtNum(n.km) })}</div>
    </div>
  }
  const q = L.quest
  if (!q.questDay) return <div className="lg-window lg-quest">
    <div className="lg-sys">{lt('Daily quest')}</div>
    <div className="lg-quest-line">{lt('Rest day')}</div>
    <div className="small muted">{lt('No quest today. Anything you do still gives XP.')}</div>
  </div>
  return <div className={'lg-window lg-quest' + (q.done ? ' done' : '')}>
    <div className="lg-sys">{lt('Daily quest')}</div>
    <div className="lg-quest-line">{q.done ? <><Icon name="check" /> {lt('Quest complete!')}</> : lt('Finish {s} work sets or run {k} km', { s: q.need.sets, k: fmtNum(q.need.km) })}</div>
    <Bar value={Math.max(q.have.sets / q.need.sets, q.have.km / q.need.km)} max={1} />
    <div className="small muted">{lt('{h} of {s} sets · {k} of {km} km', { h: q.have.sets, s: q.need.sets, k: fmtNum(q.have.km), km: fmtNum(q.need.km) })}</div>
  </div>
}

function Status({ S, update }) {
  const L = useMemo(() => computeLevel(S), [S])
  const [help, setHelp] = useState(false)
  const nextRank = RANKS[RANKS.indexOf(L.rank) + 1]
  const stats = [
    ['str', 'Strength', 'Heavy sets (up to 12 reps)'],
    ['end', 'Endurance', 'Long sets, timed sets and cardio'],
    ['agi', 'Agility', 'Kilometres run'],
    ['vit', 'Vitality', 'Days trained'],
  ]
  const maxStat = Math.max(20, ...Object.values(L.stats))
  const nav = useNavigate()
  return <>
    <div className="sc-actions">
      <Button variant="primary" icon="play" onClick={() => nav('/run')}>{lt('Start run')}</Button>
      <Button variant="tinted" icon="person" onClick={() => nav('/level?tab=feed')}>{lt('Feed')}</Button>
    </div>
    <div className="lg-window lg-status">
      <div className="lg-sys">STATUS</div>
      <div className="lg-head">
        <RankBadge rank={L.rank} size="lg" />
        <div className="lg-head-main">
          <div className="lg-level">{lt('Level {n}', { n: L.level })}</div>
          <Bar value={L.into} max={L.next} />
          <div className="small muted">{lt('{n} XP to the next level', { n: fmtNum(L.next - L.into) })}{nextRank ? ` · ${lt('Rank {r}', { r: nextRank })}: ${lt('Level {n}', { n: RANK_FLOOR[nextRank] })}` : ''}</div>
        </div>
      </div>
      <div className="lg-tiles">
        <div><span>{lt('Total XP')}</span><b>{fmtNum(L.xp)}</b></div>
        <div><span>{lt('Streak')}</span><b>{ltDays(L.streak)}</b></div>
        <div><span>{lt('Best streak')}</span><b>{ltDays(L.bestStreak)}</b></div>
        {L.xpLost > 0 && <div className="lost"><span>{lt('Lost to penalties')}</span><b>{fmtNum(L.xpLost)}</b></div>}
      </div>
    </div>

    <QuestCard L={L} />

    <div className="lg-window">
      <div className="lg-sys">{lt('Attributes')}</div>
      {stats.map(([k, name, hint]) => <div key={k} className="lg-stat">
        <div className="lg-stat-top"><b>{lt(name)}</b><span className="lg-stat-v">{L.stats[k]}</span></div>
        <Bar value={L.stats[k]} max={maxStat} />
        <div className="small muted">{lt(hint)}</div>
      </div>)}
    </div>

    <RunRecordsCard S={S} />
    <AchievementsCard S={S} />

    <div className="lg-window">
      <div className="lg-sys">{lt('Quest days')}</div>
      <DayPicker days={L.days} onChange={days => days.length && update(s => { s.levelGym = { ...s.levelGym, days, _ts: Date.now() } })} />
      <div className="small muted" style={{ marginTop: 8 }}>{lt('Finish {s} work sets or run {k} km', { s: QUEST_SETS[L.rank], k: fmtNum(L.quest.need.km) })}</div>
    </div>

    <div className="lg-window">
      <button type="button" className="lg-help" onClick={() => setHelp(!help)} aria-expanded={help}>
        <span className="lg-sys">{lt('How XP works')}</span><Icon name={help ? 'chevronUp' : 'chevronDown'} />
      </button>
      {help && <ul className="lg-list">
        <li>{lt('A set: 5 XP plus the weight × reps relative to your body weight, up to 40.')}</li>
        <li>{lt('A workout: +50. A new best (estimated 1RM): +100, up to 3 per workout.')}</li>
        <li>{lt('A run: 30 XP per km. Other sport: by the minute.')}</li>
        <li>{lt('A daily quest: +30, and +10 per day of streak (up to +100).')}</li>
        <li>{lt('At most 2,500 XP a day.')}</li>
      </ul>}
    </div>

    <div className="lg-off">
      <Button variant="plain" size="sm" onClick={() => { update(s => { s.levelGym = { _ts: Date.now() } }); useUI.getState().toast(lt('LevelGym is off. Your workouts are kept; switching it on again starts the quests from that day.')) }}>{lt('Turn LevelGym off')}</Button>
    </div>
  </>
}

/* ---------- Arena ---------- */

const fmtScore = (kind, v) => (v == null ? '–' : kind === 'frequency' || kind === 'xp' ? fmtNum(Math.round(v)) : fmtNum(Math.round(v * 10) / 10))

function ChallengeForm({ S, target, onDone, onCancel }) {
  const [kind, setKind] = useState('volume')
  const [days, setDays] = useState(7)
  const exIds = useMemo(() => loggedExercises(S), [S])
  const [exId, setExId] = useState(exIds[0] || '')
  const [busy, setBusy] = useState(false)
  const nameOf = id => exerciseNameFor(exOr(id))
  const send = async () => {
    setBusy(true)
    try {
      await arenaChallenge({ opponent: target.id, kind, days, ...(kind === 'strength' ? { exId, exName: nameOf(exId) } : {}) })
      useUI.getState().toast(lt('Challenge sent'))
      onDone()
    } catch (e) { useUI.getState().toast(e.message) } finally { setBusy(false) }
  }
  return <div className="lg-window lg-form">
    <div className="lg-sys">{lt('Challenge {name}', { name: target.name })}</div>
    <div className="lg-label">{lt('Kind')}</div>
    <div className="lg-kinds">
      {Object.entries(KIND).map(([k, v]) => <button key={k} type="button" className={'lg-kind' + (kind === k ? ' on' : '')} aria-pressed={kind === k} onClick={() => setKind(k)}>
        <Icon name={v.icon} /><b>{lt(v.title)}</b><span>{lt(v.desc)}</span>
      </button>)}
    </div>
    {kind === 'strength' && <>
      <div className="lg-label">{lt('Exercise')}</div>
      {exIds.length
        ? <select className="lg-select" value={exId} onChange={e => setExId(e.target.value)}>{exIds.map(id => <option key={id} value={id}>{nameOf(id)}</option>)}</select>
        : <div className="small muted">{lt('Pick an exercise you have logged')}</div>}
    </>}
    <div className="lg-label">{lt('Length')}</div>
    <Segmented options={[3, 7, 14, 30].map(n => ({ value: n, label: ltDays(n) }))} value={days} onChange={setDays} />
    <p className="small muted">{lt('Only sessions started after the accept count. The server scores both sides.')}</p>
    <div className="row" style={{ gap: 8 }}>
      <Button variant="primary" icon="bolt" onClick={send} disabled={busy || (kind === 'strength' && !exId)}>{lt('Send challenge')}</Button>
      <Button onClick={onCancel}>{lt('Cancel')}</Button>
    </div>
  </div>
}

/** A running duel's map: your runs in blue, theirs in their colour, inside the duel's days. */
function DuelMap({ c, me, other }) {
  const them = c.by === me ? c.vs : c.by
  const lines = useMemo(() => [
    ...(c.routes[them] || []).map(r => ({ points: decode(r.route), color: RIVAL_COLORS[0] })),
    ...(c.routes[me] || []).map(r => ({ points: decode(r.route), color: MY_COLOR })),
  ], [c, me, them])
  if (!lines.length) return <p className="small muted" style={{ marginTop: 8 }}>{lt('No GPS runs in this duel yet. Runs recorded in LevelGym show up here on the map.')}</p>
  return <div className="duel-map">
    <div className="duel-legend"><span><i style={{ background: MY_COLOR }} />{lt('You')}</span><span><i style={{ background: RIVAL_COLORS[0] }} />{other}</span></div>
    <RouteMap others={lines} height={220} interactive />
  </div>
}

function ChallengeRow({ c, me, onAnswer }) {
  const k = KIND[c.kind] || KIND.volume
  const other = c.by === me ? c.vsName : c.byName
  const mine = c.scores ? c.scores[me] : null
  const theirs = c.scores ? c.scores[c.by === me ? c.vs : c.by] : null
  const title = lt(k.title) + (c.kind === 'strength' && c.exName ? ` · ${c.exName}` : '') + ` · ${ltDays(c.days)}`
  let status = null
  if (c.status === 'pending') status = c.vs === me ? lt('{a} challenged you', { a: c.byName }) : lt('Waiting for {b}', { b: c.vsName })
  else if (c.status === 'active') status = lt('Ends {d}', { d: dayLabel(c.to) })
  else if (c.status === 'done') status = c.winner === 'draw' ? lt('Draw') : c.winner === me ? lt('You won') : lt('You lost')
  else status = lt(c.status === 'declined' ? 'Declined' : c.status === 'cancelled' ? 'Cancelled' : 'Expired')
  const tone = c.status === 'done' ? (c.winner === me ? ' win' : c.winner === 'draw' ? '' : ' loss') : ''
  const top = Math.max(mine || 0, theirs || 0)
  return <div className={'lg-ch' + tone}>
    <div className="lg-ch-top"><Icon name={k.icon} /><b>{title}</b></div>
    <div className="small">{status}</div>
    {(c.status === 'active' || c.status === 'done') && <div className="lg-vs">
      <div><span>{lt('You')}</span><Bar value={mine || 0} max={top} /><b>{fmtScore(c.kind, mine)} {lt(k.unit)}</b></div>
      <div><span>{other}</span><Bar value={theirs || 0} max={top} tone="foe" /><b>{fmtScore(c.kind, theirs)} {lt(k.unit)}</b></div>
    </div>}
    {c.kind === 'run' && c.routes && <DuelMap c={c} me={me} other={other} />}
    {c.status === 'pending' && <div className="row" style={{ gap: 8, marginTop: 8 }}>
      {c.vs === me ? <>
        <Button size="sm" variant="primary" onClick={() => onAnswer(c.id, 'accept')}>{lt('Accept')}</Button>
        <Button size="sm" onClick={() => onAnswer(c.id, 'decline')}>{lt('Decline')}</Button>
      </> : <Button size="sm" onClick={() => onAnswer(c.id, 'cancel')}>{lt('Withdraw')}</Button>}
    </div>}
  </div>
}

function Arena({ S, vs }) {
  const nav = useNavigate()
  const [who, setWho] = useState('all')
  const user = useStore(s => s.user)
  const isGuest = useStore(s => s.isGuest())
  const [data, setData] = useState(null)
  const [err, setErr] = useState(null)
  const [target, setTarget] = useState(null)
  const signedIn = !!user && !isGuest && !user.guest
  const load = useCallback(async () => {
    setErr(null)
    try { setData(await arenaOverview()) }
    catch (e) { setErr(e?.code === 'arena-off' || e?.status === 404 ? 'off' : e?.status === 0 || e?.code === 'not-paired' ? 'local' : 'net') }
  }, [])
  useEffect(() => { if (signedIn) load() }, [signedIn, load])
  // From a profile's Challenge button: open the form for that player once the list is in.
  useEffect(() => {
    if (!vs || !data?.players) return
    const p = data.players.find(x => x.id === vs)
    if (p && p.id !== data.me?.id) setTarget(p)
  }, [vs, data])
  const answer = async (id, action) => {
    try { await arenaRespond(id, action); await load() } catch (e) { useUI.getState().toast(e.message) }
  }

  if (!signedIn || err === 'local') return <div className="lg-window"><div className="lg-sys">{lt('Arena')}</div>
    <p><b>{lt('The Arena needs an account on a LevelGym server.')}</b></p>
    <p className="small muted">{lt('Sign in on a server to challenge other players. On a phone on its own, your Status still works.')}</p></div>
  if (err) return <div className="lg-window"><p>{err === 'off' ? lt('The Arena is off on this server.') : lt('Could not reach the Arena.')}</p>
    {err !== 'off' && <Button onClick={load}>{lt('Try again')}</Button>}</div>
  if (!data) return <div className="lg-window"><div className="lg-sys">{lt('Arena')}</div><div className="lg-loading" /></div>
  if (!data.on) return <div className="lg-window"><p>{levelGymOn(S) ? lt('Your changes are still syncing. Pull down or wait a moment.') : lt('Start LevelGym first, in Status.')}</p>
    {levelGymOn(S) && <Button onClick={load}>{lt('Try again')}</Button>}</div>

  const me = data.me
  const groups = [
    ['Incoming', data.challenges.filter(c => c.status === 'pending')],
    ['Live', data.challenges.filter(c => c.status === 'active')],
    ['Finished', data.challenges.filter(c => !['pending', 'active'].includes(c.status)).slice(0, 15)],
  ]
  return <>
    <div className="lg-window lg-me">
      <RankBadge rank={me.rank} />
      <div className="lg-me-main"><b>{me.name}</b><div className="small muted">{lt('Level {n}', { n: me.level })}</div></div>
      <div className="lg-me-nums">
        <div><span>{lt('Rating')}</span><b>{me.rating}</b></div>
        <div><span>{lt('Place')}</span><b>#{me.place}</b></div>
        <div><span>{lt('Record')}</span><b>{lt('{w}W {l}L {d}D', me.record)}</b></div>
      </div>
    </div>

    {target && <ChallengeForm S={S} target={target} onCancel={() => setTarget(null)} onDone={() => { setTarget(null); load() }} />}

    <div className="lg-window">
      <div className="lg-sys">{lt('Challenges')}</div>
      {data.challenges.length === 0 && <p className="small muted">{lt('No challenges yet. Pick someone in the ranking.')}</p>}
      {groups.map(([title, list]) => list.length > 0 && <div key={title}>
        <div className="lg-label">{lt(title)}</div>
        {list.map(c => <ChallengeRow key={c.id} c={c} me={me.id} onAnswer={answer} />)}
      </div>)}
    </div>

    <div className="lg-window">
      <div className="lg-sys">{lt('Ranking')}</div>
      <Segmented options={[{ value: 'all', label: lt('Everyone') }, { value: 'friends', label: lt('Friends') }, { value: 'following', label: lt('Following') }]} value={who} onChange={setWho} />
      {data.players.length < 2 && <p className="small muted">{lt('Nobody else here yet. Invite friends to this server.')}</p>}
      {who !== 'all' && !data.players.some(p => p.id !== me.id && (who === 'friends' ? p.friend : p.following)) && <p className="small muted">{who === 'friends' ? lt('No friends yet: friends are people who follow each other.') : lt('You don’t follow anyone yet.')}</p>}
      <ol className="lg-ranking">
        {data.players.filter(p => who === 'all' || p.id === me.id || (who === 'friends' ? p.friend : p.following)).map(p => <li key={p.id} className={p.id === me.id ? 'me' : ''} onClick={() => p.id !== me.id && nav('/level/u/' + p.id)}>
          <span className="lg-place">{p.place}</span>
          <RankBadge rank={p.rank} size="sm" />
          <div className="lg-rk-main"><b>{p.id === me.id ? `${p.name} (${lt('You')})` : p.name}{p.friend ? ' · ' + lt('Friend') : ''}</b>
            <div className="small muted">{lt('Level {n}', { n: p.level })} · {lt('{w}W {l}L {d}D', p.record)}{p.penalty ? ` · ${lt('Penalty open')}` : ''}</div></div>
          <b className="lg-rating">{p.rating}</b>
          {p.id !== me.id && <Button size="sm" variant="tinted" onClick={e => { e.stopPropagation(); setTarget(p); window.scrollTo?.({ top: 0, behavior: 'smooth' }) }}>{lt('Challenge')}</Button>}
        </li>)}
      </ol>
    </div>
  </>
}

/* ---------- the page ---------- */

export default function Level() {
  const nav = useNavigate()
  const S = useStore(s => s.S)
  const update = useStore(s => s.update)
  const [params, setParams] = useSearchParams()
  const tab = ['arena', 'feed'].includes(params.get('tab')) ? params.get('tab') : 'status'
  const on = levelGymOn(S)
  return <div className="lg-page">
    <div className="hdr"><button className="iconbtn" data-back="/home" onClick={() => nav('/home')} aria-label={lt('LevelGym')}><Icon name="chevronLeft" /></button>
      <div style={{ flex: 1, marginInlineStart: 12 }}><h1>{lt('LevelGym')}</h1></div></div>
    {on && <Segmented options={[{ value: 'status', label: lt('Status') }, { value: 'feed', label: lt('Feed') }, { value: 'arena', label: lt('Arena') }]} value={tab}
      onChange={v => setParams(v === 'status' ? {} : { tab: v }, { replace: true })} />}
    {!on ? <Intro S={S} update={update} /> : tab === 'arena' ? <Arena S={S} vs={params.get('vs')} /> : tab === 'feed' ? <Feed /> : <Status S={S} update={update} />}
  </div>
}
