// A run's route on a map (Leaflet), in LevelGym's look: a quiet dark base map so the route stands
// out, a thick line with a dark outline, a green start, a chequered finish, a marker on each km,
// and while running a pulsing dot where you are.
//   points       the main route [{ lat, lng }] (your run), drawn in MY_COLOR
//   others       more routes under it, each { points, color } (a duel opponent's runs; your other
//                runs in a duel)
//   live         follow the last point as the route grows (the run tracker)
//   interactive  off: a still picture for the feed, no zoom buttons, no dragging
// Base map © OpenStreetMap contributors, credited on the map.
import { useEffect, useMemo, useRef, useState } from 'react'
import L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import { kmMarkers, stretches } from '../lib/run-track.js'

// OpenStreetMap's own tiles (free, no key), softened by a CSS filter (.map-light / .map-dark in
// Level.css), so no other map provider or account is needed. Light is the default, easier to read
// outdoors; the ☀️/🌙 button on the map switches, and every map follows the choice.
const TILES = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png'
const ATTRIBUTION = '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a>'
export const MY_COLOR = '#39b8ff'
export const RIVAL_COLORS = ['#ff9f0a', '#ff4d6d', '#bf5af2', '#30d158', '#ffd60a']
const OUTLINE = '#05070d'

const STYLE_KEY = 'lg_map_style'
const readStyle = () => { try { return localStorage.getItem(STYLE_KEY) === 'dark' ? 'dark' : 'light' } catch { return 'light' } }
function useMapStyle() {
  const [style, setStyle] = useState(readStyle)
  useEffect(() => {
    const on = () => setStyle(readStyle())
    window.addEventListener('lg-map-style', on)
    return () => window.removeEventListener('lg-map-style', on)
  }, [])
  const toggle = () => {
    const next = style === 'dark' ? 'light' : 'dark'
    try { localStorage.setItem(STYLE_KEY, next) } catch { /* private mode: this map only */ }
    setStyle(next)
    window.dispatchEvent(new Event('lg-map-style'))
  }
  return [style, toggle]
}

const icon = (cls, html = '', size = 18) => L.divIcon({ className: 'rmk ' + cls, html, iconSize: [size, size], iconAnchor: [size / 2, size / 2] })
const START = icon('rmk-start', '', 16)
const FINISH = icon('rmk-finish', '', 18)
const HERE = icon('rmk-here', '<span></span>', 22)
const kmIcon = (n, color) => L.divIcon({ className: 'rmk rmk-km', html: `<span style="border-color:${color}">${n}</span>`, iconSize: [20, 20], iconAnchor: [10, 10] })

/** Two polylines in one: a wide dark outline under the coloured line, so it reads on any street. */
function drawLine(group, ll, color, weight = 5, opacity = 1) {
  L.polyline(ll, { color: OUTLINE, weight: weight + 4, opacity: 0.85 * opacity, lineCap: 'round', lineJoin: 'round', interactive: false }).addTo(group)
  return L.polyline(ll, { color, weight, opacity, lineCap: 'round', lineJoin: 'round', interactive: false }).addTo(group)
}

/** A track that may have gaps (GPS off while the screen was): each stretch drawn as a line, each gap
 *  as a thin grey dashed one, so a straight line across a block never pretends to be a road. */
function drawTrack(group, points, color, weight = 5, opacity = 1) {
  const parts = stretches(points).map(part => part.map(p => [p.lat, p.lng]))
  parts.forEach((ll, i) => {
    if (i > 0) {
      const prev = parts[i - 1]
      L.polyline([prev[prev.length - 1], ll[0]], { color: '#8e8e93', weight: 3, opacity: 0.9 * opacity, dashArray: '2 8', lineCap: 'round', interactive: false }).addTo(group)
    }
    if (ll.length > 1) drawLine(group, ll, color, weight, opacity)
  })
}

export default function RouteMap({ points = [], others = [], live = false, interactive = true, height = 240, className = '', kmMarks = true }) {
  const box = useRef(null), map = useRef(null), mine = useRef(null), under = useRef(null), followed = useRef(false)
  const [style, toggle] = useMapStyle()

  useEffect(() => {
    const m = L.map(box.current, {
      zoomControl: false, attributionControl: true, dragging: interactive, scrollWheelZoom: false,
      doubleClickZoom: interactive, touchZoom: interactive, boxZoom: false, keyboard: interactive, tap: false,
      zoomSnap: 1, fadeAnimation: true,
    })
    if (interactive) L.control.zoom({ position: 'topright' }).addTo(m)
    m.attributionControl.setPrefix(false)
    L.tileLayer(TILES, { maxZoom: 19, attribution: ATTRIBUTION, className: 'rm-tiles' }).addTo(m)
    m.setView([-15.78, -47.93], 3)
    under.current = L.layerGroup().addTo(m)
    mine.current = L.layerGroup().addTo(m)
    map.current = m
    const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(() => m.invalidateSize()) : null
    ro?.observe(box.current)
    return () => { ro?.disconnect(); m.remove(); map.current = null }
  }, [interactive])

  const othersKey = useMemo(() => others.map(o => (o.color || '') + ':' + (o.points?.length || 0) + ':' + (o.points?.[0]?.lat ?? '')).join('|'), [others])

  // Other routes, under yours: each with its outline, start and finish, in its colour.
  useEffect(() => {
    const m = map.current, g = under.current
    if (!m || !g) return
    g.clearLayers()
    for (const o of others) {
      const ll = (o.points || []).map(p => [p.lat, p.lng])
      if (ll.length < 2) continue
      drawTrack(g, o.points, o.color || RIVAL_COLORS[0], 4, 0.9)
      if (!live) L.marker(ll[ll.length - 1], { icon: icon('rmk-end-dot', `<span style="background:${o.color || RIVAL_COLORS[0]}"></span>`, 12), interactive: false, keyboard: false }).addTo(g)
    }
    if (!live && !points.length) {
      const all = others.flatMap(o => (o.points || []).map(p => [p.lat, p.lng]))
      if (all.length > 1) m.fitBounds(L.latLngBounds(all), { padding: [22, 22], maxZoom: 17 })
    }
  }, [othersKey, live, points.length])

  // Your route: outline and line, km markers, start, and the finish (or where you are, live).
  useEffect(() => {
    const m = map.current, g = mine.current
    if (!m || !g) return
    g.clearLayers()
    const ll = points.map(p => [p.lat, p.lng])
    if (!ll.length) return
    if (ll.length > 1) drawTrack(g, points, MY_COLOR, 5)
    if (kmMarks && ll.length > 1) for (const k of kmMarkers(points)) L.marker([k.lat, k.lng], { icon: kmIcon(k.km, MY_COLOR), interactive: false, keyboard: false }).addTo(g)
    L.marker(ll[0], { icon: START, interactive: false, keyboard: false }).addTo(g)
    const last = ll[ll.length - 1]
    L.marker(last, { icon: live ? HERE : FINISH, interactive: false, keyboard: false, zIndexOffset: 1000 }).addTo(g)
    if (live) {
      if (!followed.current) { m.setView(last, 17); followed.current = true } else m.panTo(last, { animate: true })
    } else if (ll.length > 1) {
      const rest = others.flatMap(o => (o.points || []).map(p => [p.lat, p.lng]))
      m.fitBounds(L.latLngBounds(ll.concat(rest)), { padding: [22, 22], maxZoom: 17 })
    } else m.setView(last, 16)
  }, [points, live, kmMarks])

  return <div className={'route-map-wrap map-' + style + (className ? ' ' + className : '')}>
    <div ref={box} className={'route-map' + (interactive ? '' : ' still')} style={{ height }} aria-label="Mapa da rota" role="img" />
    <button type="button" className="rm-style" onClick={e => { e.stopPropagation(); toggle() }}
      aria-label={style === 'dark' ? 'Mapa claro' : 'Mapa escuro'} title={style === 'dark' ? 'Mapa claro' : 'Mapa escuro'}>{style === 'dark' ? '☀️' : '🌙'}</button>
  </div>
}
