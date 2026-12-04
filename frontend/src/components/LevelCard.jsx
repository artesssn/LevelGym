// LevelGym pieces shared by the Home card and the Level page (views/Level.jsx).
import { useMemo } from 'react'
import { useNavigate } from 'react-router-dom'
import { computeLevel } from '../lib/leveling-core.js'
import { lt } from '../lib/levelgym-text.js'
import { fmtNum } from '../lib/format.js'
import Icon from './Icon.jsx'
import '../views/Level.css'

export function RankBadge({ rank, size = 'md' }) {
  return <span className={`lg-rank lg-rank-${rank} lg-rank-${size}`} aria-label={lt('Rank {r}', { r: rank })}>{rank}</span>
}

export function Bar({ value, max, tone = '' }) {
  const p = max > 0 ? Math.max(0, Math.min(100, (value / max) * 100)) : 0
  return <div className={'lg-bar ' + tone}><div style={{ width: p + '%' }} /></div>
}

/** The Home card: rank, level, XP bar and today's quest, one tap to the page. */
export function LevelHomeCard({ S }) {
  const nav = useNavigate()
  const L = useMemo(() => computeLevel(S), [S])
  if (!L.on) return <button type="button" className="lg-window lg-home lg-home-off" onClick={() => nav('/level')}>
    <div className="lg-sys">LEVELGYM</div><b>{lt('Wake up your Status')}</b><Icon name="chevronRight" />
  </button>
  const q = L.penalty ? L.penalty : L.quest
  const need = L.penalty ? L.penalty.need : L.quest.need
  return <button type="button" className={'lg-window lg-home' + (L.penalty ? ' lg-penalty' : '')} onClick={() => nav('/level')}>
    <RankBadge rank={L.rank} />
    <div className="lg-home-main">
      <div className="lg-home-top"><b>{lt('Level {n}', { n: L.level })}</b><span className="small muted">{fmtNum(L.into)} / {fmtNum(L.next)} XP</span></div>
      <Bar value={L.into} max={L.next} />
      <div className="small">{L.penalty ? lt('Penalty quest') + ': ' : L.quest.questDay && !L.quest.done ? lt('Daily quest') + ': ' : ''}
        {L.penalty || L.quest.questDay ? (L.quest.done && !L.penalty ? lt('Quest complete!') : lt('{h} of {s} sets · {k} of {km} km', { h: q.have.sets, s: need.sets, k: fmtNum(q.have.km), km: fmtNum(need.km) })) : lt('Rest day')}</div>
    </div>
    <Icon name="chevronRight" />
  </button>
}
