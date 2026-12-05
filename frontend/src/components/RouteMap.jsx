// A run's route on an OpenStreetMap map (Leaflet). `points` is [{ lat, lng }]; with `live` the map
// follows the last point as it grows, otherwise it fits the whole route. `interactive` off makes
// a still card for the feed. `others` are more routes under it, each { points, color } (a duel
// opponent's runs). Tiles are © OpenStreetMap contributors, credited on the map.
import { useEffect, useRef } from 'react'
import L from 'leaflet'
import 'leaflet/dist/leaflet.css'

const TILES = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png'
export const MY_COLOR = '#39b8ff'
export const RIVAL_COLORS = ['#ff9f0a', '#ff4d6d', '#bf5af2', '#30d158', '#ffd60a']
const LINE = { color: MY_COLOR, weight: 5, opacity: 0.95, lineCap: 'round', lineJoin: 'round' }

export default function RouteMap({ points = [], others = [], live = false, interactive = true, height = 240, className = '' }) {
  const box = useRef(null), map = useRef(null), line = useRef(null), dot = useRef(null), start = useRef(null), followed = useRef(false), extra = useRef(null)

  useEffect(() => {
    const m = L.map(box.current, {
      zoomControl: interactive, attributionControl: true, dragging: interactive, scrollWheelZoom: interactive,
      doubleClickZoom: interactive, touchZoom: interactive, boxZoom: false, keyboard: interactive, tap: false,
    })
    L.tileLayer(TILES, { maxZoom: 19, attribution: '© OpenStreetMap' }).addTo(m)
    m.setView([-15.78, -47.93], 3)
    extra.current = L.layerGroup().addTo(m)
    line.current = L.polyline([], LINE).addTo(m)
    map.current = m
    const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(() => m.invalidateSize()) : null
    ro?.observe(box.current)
    return () => { ro?.disconnect(); m.remove(); map.current = null }
  }, [interactive])

  // The other routes: redrawn when they change, under the main line.
  useEffect(() => {
    const m = map.current
    if (!m || !extra.current) return
    extra.current.clearLayers()
    const all = []
    for (const o of others) {
      const ll = (o.points || []).map(p => [p.lat, p.lng])
      if (ll.length < 2) continue
      L.polyline(ll, { color: o.color || RIVAL_COLORS[0], weight: 4, opacity: 0.85, lineCap: 'round', lineJoin: 'round', dashArray: o.dashed ? '6 8' : null }).addTo(extra.current)
      all.push(...ll)
    }
    line.current?.bringToFront()
    if (!live && !points.length && all.length) m.fitBounds(L.latLngBounds(all), { padding: [18, 18], maxZoom: 17 })
  }, [others, live, points.length])

  useEffect(() => {
    const m = map.current
    if (!m) return
    const ll = points.map(p => [p.lat, p.lng])
    line.current.setLatLngs(ll)
    if (!ll.length) return
    if (!start.current) start.current = L.circleMarker(ll[0], { radius: 6, color: '#fff', weight: 2, fillColor: '#30d158', fillOpacity: 1 }).addTo(m)
    else start.current.setLatLng(ll[0])
    const last = ll[ll.length - 1]
    if (!dot.current) dot.current = L.circleMarker(last, { radius: 7, color: '#fff', weight: 3, fillColor: live ? '#39b8ff' : '#ff4d6d', fillOpacity: 1 }).addTo(m)
    else dot.current.setLatLng(last)
    if (live) {
      if (!followed.current) { m.setView(last, 17); followed.current = true } else m.panTo(last, { animate: true })
    } else if (ll.length > 1) {
      const rest = others.flatMap(o => (o.points || []).map(p => [p.lat, p.lng]))
      m.fitBounds(L.latLngBounds(ll.concat(rest)), { padding: [18, 18], maxZoom: 17 })
    }
    else m.setView(last, 16)
  }, [points, live])

  return <div ref={box} className={'route-map ' + className} style={{ height, borderRadius: 12, overflow: 'hidden', zIndex: 0 }} aria-label="Mapa da rota" role="img" />
}
