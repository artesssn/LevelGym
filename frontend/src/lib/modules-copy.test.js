import { describe, expect, it } from 'vitest'
import { MODULES, GROUPS, PRESETS } from './modules.js'
import { moduleCopy, groupCopy, presetCopy } from './modules-copy.js'
// LevelGym shows its own name wherever the source text says openGym (lib/i18n-core.js brand).
const brand = s => s.replaceAll('openGym', 'LevelGym')

describe('modules-copy', () => {
  it('says in t() exactly the English modules.js keeps (the search matches on it)', () => {
    const m = moduleCopy(), g = groupCopy(), p = presetCopy()
    for (const x of MODULES) expect(m[x.id]).toEqual([brand(x.title), brand(x.desc)])
    for (const x of GROUPS) expect(g[x.id]).toBe(brand(x.title))
    for (const x of PRESETS) expect(p[x.id]).toEqual([brand(x.title), brand(x.desc)])
    expect(Object.keys(m)).toHaveLength(MODULES.length)
  })
})
