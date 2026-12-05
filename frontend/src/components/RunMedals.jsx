// LevelGym running records on screen: medal chips (a run's records), the "Running records" and
// "Achievements" windows of the Status tab, and the records on someone's profile.
import { useMemo, useState } from 'react'
import { runMedals, RUN_DISTANCES } from '../lib/leveling-core.js'
import { runAchievements } from '../lib/run-records.js'
import { lt } from '../lib/levelgym-text.js'
import { fmtClock, fmtPace } from '../lib/run-track.js'
import { fmtDate } from '../lib/format.js'
import { Bar } from './LevelCard.jsx'

const NAME = { '400m': '400 m', '1k': '1 km', '1mi': '1 mile', '5k': '5 km', '10k': '10 km', half: 'Half marathon', marathon: 'Marathon' }
const METRES = Object.fromEntries(RUN_DISTANCES.map(d => [d.key, d.m]))
export const distName = key => lt(NAME[key] || key)
const MEDAL = ['', '🥇', '🥈', '🥉']
const day = d => { try { return fmtDate(d) } catch { return d } }
const pace = (key, sec) => fmtPace(sec / (METRES[key] / 1000))

/** What a place means: a record, or the second or third best. */
export const placeText = p => (p === 1 ? lt('Personal record') : p === 2 ? lt('2nd best') : lt('3rd best'))

/** The medals one run earned, biggest distance first. */
export function MedalChips({ medals }) {
  if (!medals?.length) return null
  const list = medals.slice().sort((a, b) => METRES[b.key] - METRES[a.key])
  return <ul className="rm-chips">
    {list.map(m => <li key={m.key} className={'rm-chip p' + m.place}>
      <span aria-hidden="true">{MEDAL[m.place]}</span> <b>{distName(m.key)}</b> {fmtClock(m.sec)} <span className="rm-chip-p">{placeText(m.place)}</span>
    </li>)}
  </ul>
}

/** A big banner per medal, for the summary right after a run. */
export function MedalBanners({ medals }) {
  if (!medals?.length) return null
  const list = medals.slice().sort((a, b) => a.place - b.place || METRES[b.key] - METRES[a.key])
  return <div className="rm-banners">
    {list.map(m => <div key={m.key} className={'rm-banner p' + m.place}>
      <span className="rm-banner-medal" aria-hidden="true">{MEDAL[m.place]}</span>
      <div><b>{m.place === 1 ? lt('New record: {d} in {t}!', { d: distName(m.key), t: fmtClock(m.sec) }) : lt('{p} {d}: {t}', { p: placeText(m.place), d: distName(m.key), t: fmtClock(m.sec) })}</b>
        <span className="small muted">{pace(m.key, m.sec)} /km</span></div>
    </div>)}
  </div>
}

/** Running records: the top three of each distance. */
export function RunRecordsCard({ S }) {
  const { records } = useMemo(() => runMedals(S), [S])
  const keys = RUN_DISTANCES.map(d => d.key).filter(k => records[k]?.length)
  return <div className="lg-window">
    <div className="lg-sys">{lt('Running records')}</div>
    {!keys.length && <p className="small muted">{lt('Run at least 400 m with the GPS and your best times show up here.')}</p>}
    {keys.map(k => <div key={k} className="rm-dist">
      <div className="rm-dist-name">{distName(k)}</div>
      <ol className="rm-top">
        {records[k].map((r, i) => <li key={r.id + i}>
          <span aria-hidden="true">{MEDAL[i + 1]}</span><b>{fmtClock(r.sec)}</b>
          <span className="small muted">{pace(k, r.sec)} /km · {day(r.d)}</span>
        </li>)}
      </ol>
    </div>)}
  </div>
}

/** Achievements: earned ones lit with their day, the rest with how far along. */
export function AchievementsCard({ S }) {
  const list = useMemo(() => runAchievements(S), [S])
  const [all, setAll] = useState(false)
  const done = list.filter(a => a.done).length
  const shown = all ? list : list.filter(a => a.done).concat(list.filter(a => !a.done).slice(0, 3))
  return <div className="lg-window">
    <div className="lg-sys">{lt('Achievements')} · {done}/{list.length}</div>
    <ul className="rm-ach">
      {shown.map(a => <li key={a.id} className={a.done ? 'done' : ''}>
        <span className="rm-ach-icon" aria-hidden="true">{a.icon}</span>
        <div className="rm-ach-main"><b>{lt(a.title)}</b>
          <span className="small muted">{a.done ? lt('Earned {d}', { d: day(a.day) }) : lt(a.desc)}</span>
          {!a.done && a.kind !== 'count' && <Bar value={a.have} max={a.need} />}
          {!a.done && a.kind === 'count' && <span className="small muted">{a.have}/{a.need}</span>}
        </div>
      </li>)}
    </ul>
    {list.length > shown.length || all ? <button type="button" className="lg-help rm-more" onClick={() => setAll(!all)}>{all ? lt('Show less') : lt('See all')}</button> : null}
  </div>
}

/** Someone's best time per distance, on their profile. */
export function ProfileRecords({ records }) {
  const keys = RUN_DISTANCES.map(d => d.key).filter(k => records?.[k])
  if (!keys.length) return null
  return <div className="lg-window">
    <div className="lg-sys">{lt('Running records')}</div>
    <ul className="rm-prof">{keys.map(k => <li key={k}><span>{distName(k)}</span><b>{fmtClock(records[k].sec)}</b><span className="small muted">{pace(k, records[k].sec)} /km</span></li>)}</ul>
  </div>
}

/** The medals a run about to be saved would earn, against the runs already saved. */
export function medalsIfSaved(S, efforts) {
  const { records } = runMedals(S)
  const out = []
  for (const { key } of RUN_DISTANCES) {
    const sec = efforts?.[key]
    if (!(sec > 0)) continue
    const place = (records[key] || []).filter(r => r.sec < sec).length + 1
    if (place <= 3) out.push({ key, sec, place })
  }
  return out
}
