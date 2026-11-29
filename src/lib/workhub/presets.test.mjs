import test from 'node:test'
import assert from 'node:assert/strict'
import { HUB_TABS, filtersForTab, tabById, DEFAULT_TAB } from './presets.js'
import { normalizeFilters } from './filters.js'

test('every hub tab has a unique id, a Hebrew label and valid filters', () => {
  const ids = new Set()
  for (const t of HUB_TABS) {
    assert.ok(!ids.has(t.id), t.id); ids.add(t.id)
    assert.match(t.label, /[֐-׿]/)
    assert.ok(['issues', 'prs'].includes(t.kind))
    assert.deepEqual(normalizeFilters(filtersForTab(t.id)), filtersForTab(t.id), `tab ${t.id} survives normalization`)
  }
})

test('unknown tab falls back to the default tab', () => {
  assert.equal(tabById('nope').id, DEFAULT_TAB)
})
