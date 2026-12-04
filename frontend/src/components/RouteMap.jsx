// A run's route on an OpenStreetMap map (Leaflet). `points` is [{ lat, lng }]; with `live` the map
// follows the last point as it grows, otherwise it fits the whole route. `interactive` off makes
// a still card for the feed. Tiles are © OpenStreetMap contributors, credited on the map.
import { useEffect, useRef } from 'react'
import L from 'leaflet'
import 'leaflet/dist/leaflet.css'

const TILES = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png'
const LINE = { color: '#39b8ff', weight: 5, opacity: 0.95, lineCap: 'round', lineJoin: 'round' }

export default function RouteMap({ points = [], live = false, interactive = true, height = 240, className = '' }) {
  const box = useRef(null), map = useRef(null), line = useRef(null), dot = useRef(null), start = useRef(null), followed = useRef(false)

  useEffect(() => {
    const m = L.map(box.current, {
      zoomControl: interactive, attributionControl: true, dragging: interactive, scrollWheelZoom: interactive,
      doubleClickZoom: interactive, touchZoom: interactive, boxZoom: false, keyboard: interactive, tap: false,
    })
    L.tileLayer(TILES, { maxZoom: 19, attribution: '© OpenStreetMap' }).addTo(m)
    m.setView([-15.78, -47.93], 3)
    line.current = L.polyline([], LINE).addTo(m)
    map.current = m
    const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(() => m.invalidateSize()) : null
    ro?.observe(box.current)
    return () => { ro?.disconnect(); m.remove(); map.current = null }
  }, [interactive])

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
    } else if (ll.length > 1) m.fitBounds(L.latLngBounds(ll), { padding: [18, 18], maxZoom: 17 })
    else m.setView(last, 16)
  }, [points, live])

  return <div ref={box} className={'route-map ' + className} style={{ height, borderRadius: 12, overflow: 'hidden', zIndex: 0 }} aria-label="Mapa da rota" role="img" />
}
