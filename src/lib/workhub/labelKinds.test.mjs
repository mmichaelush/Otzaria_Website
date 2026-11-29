import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createLabelKinds } from './labelKinds.js'

const data = JSON.parse(readFileSync(new URL('../../data/workhub/label-kinds.json', import.meta.url), 'utf8'))
const lk = createLabelKinds(data)

test('every mapped label has a known kind; unknown labels are "other" (never guessed)', () => {
  for (const [name, kind] of Object.entries(lk.map)) assert.ok(lk.kinds.includes(kind), `${name} -> ${kind}`)
  assert.equal(lk.kindOf('no-such-label-xyz'), 'other')
  assert.equal(lk.kindOf(undefined), 'other')
})

test('known labels are case-insensitive and operational ones are untouchable', () => {
  assert.equal(lk.kindOf('BUG'), 'classification')
  assert.equal(lk.kindOf('flaky-ci'), 'operational')
  assert.equal(lk.kindOf('run-ci'), 'control-security')
  assert.ok(lk.isUntouchable('run-ci'))
  assert.ok(!lk.isUntouchable('bug'))
})

test('the shipped taxonomy has exactly one kind per label and no label is both untouchable and classification', () => {
  for (const n of data.untouchable) assert.notEqual(data.labels[n], 'classification', n)
  assert.equal(new Set(Object.keys(data.labels).map((n) => n.toLowerCase())).size, Object.keys(data.labels).length)
})
