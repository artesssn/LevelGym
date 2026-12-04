import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

// lib/leveling-core.js runs in the app and on the server (api/arena/leveling-core.js), which only
// ships api/. The two copies must stay byte for byte the same, or the Arena would score a player
// differently from what their own Status screen shows.
describe('leveling core parity', () => {
  it('the app and the server carry the same file', () => {
    const app = readFileSync(fileURLToPath(new URL('./leveling-core.js', import.meta.url)), 'utf8')
    const api = readFileSync(fileURLToPath(new URL('../../../api/arena/leveling-core.js', import.meta.url)), 'utf8')
    expect(api).toBe(app)
  })
})
