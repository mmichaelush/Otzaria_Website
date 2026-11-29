// גוף הבקשה לכל פעולה: expected מהשרת, מפתח idempotency תקין, ושדות לפי ההגדרות של השרת (validate ב-definitions*).
import { describe, expect, test } from 'vitest'
import { buildActionRequest, newIdempotencyKey } from './request'

const item = { repo: 'otzaria', number: 7, key: 'otzaria#7' }
const KEY = 'abcdefgh-1234'
const build = (id, fields, expected) => buildActionRequest(id, { item, expected, fields, idempotencyKey: KEY })

describe('newIdempotencyKey', () => {
  test('תואם את אימות השרת, וכל קריאה מפתח חדש', () => {
    const a = newIdempotencyKey()
    const b = newIdempotencyKey()
    expect(a).toMatch(/^[A-Za-z0-9_-]{8,100}$/)
    expect(a).not.toBe(b)
  })
})

describe('buildActionRequest', () => {
  test('כל בקשה נושאת repo, number, expected (מהשרת), dryRun ומפתח', () => {
    const r = build('assign', { assignee: ' dana ' }, { assign: ['x'] })
    expect(r).toEqual({ action: 'assign', repo: 'otzaria', number: 7, expected: ['x'], dryRun: false, idempotencyKey: KEY, assignee: 'dana' })
    expect(build('set-labels', { add: ['a'], remove: [] }, {}).expected).toBeNull()
    expect(buildActionRequest('claim-task', { item, expected: { 'claim-task': null }, dryRun: true, idempotencyKey: KEY }).dryRun).toBe(true)
  })

  test('תוויות / משויכים ב-PR: add ו-remove תמיד רשימות', () => {
    expect(build('set-labels', {}, {})).toMatchObject({ add: [], remove: [] })
    expect(build('set-pr-assignees', { add: ['a'] }, { 'set-pr-assignees': [] })).toMatchObject({ add: ['a'], remove: [] })
  })

  test('שדות ערך: value, ומספר milestone או null', () => {
    expect(build('set-priority', { value: 'Urgent' }, { 'set-priority': 'High' })).toMatchObject({ value: 'Urgent', expected: 'High' })
    expect(build('set-issue-type', { value: null }, { 'set-issue-type': 'Bug' })).toMatchObject({ value: null, expected: 'Bug' })
    expect(build('set-milestone', { value: '4' }, {}).value).toBe(4)
    expect(build('set-milestone', { value: '' }, {}).value).toBeNull()
    expect(build('toggle-pr-draft', { value: 'ready' }, { 'toggle-pr-draft': 'draft' })).toMatchObject({ value: 'ready', expected: 'draft' })
  })

  test('קישורים: PR סוגר, אב (הקישור על ההורה), וניתוק תת-משימה (expected = הפריט כהורה)', () => {
    expect(build('link-pr-to-issue', { prRepo: 'otzaria', prNumber: '12' }, { 'link-pr-to-issue': ['otzaria#3'] })).toMatchObject({ prRepo: 'otzaria', prNumber: 12, expected: ['otzaria#3'] })
    const parent = build('link-sub-issue', { parentRepo: 'otzaria-library', parentNumber: '5' }, { 'link-sub-issue': 'x#1' })
    expect(parent).toMatchObject({ repo: 'otzaria-library', number: 5, childRepo: 'otzaria', childNumber: 7, expected: 'x#1' })
    expect(build('unlink-sub-issue', { childRepo: 'a', childNumber: 3 }, { 'unlink-sub-issue': 'otzaria#7' })).toMatchObject({ repo: 'otzaria', number: 7, childRepo: 'a', childNumber: 3, expected: 'otzaria#7' })
  })

  test('תפיסה והעברת תפיסה: ללא שדות / עם to', () => {
    expect(build('claim-task', {}, { 'claim-task': null })).toMatchObject({ action: 'claim-task', expected: null })
    expect(build('handover-claim', { to: ' avi ' }, { 'handover-claim': 'dana' })).toMatchObject({ to: 'avi', expected: 'dana' })
    expect(build('release-task', {}, { 'release-task': { assignees: ['a'], claim: null } })).not.toHaveProperty('assignee')
    expect(build('release-task', { assignee: 'dana' }, {})).toHaveProperty('assignee', 'dana')
  })

  test('העברה / שכפול / פיצול / תת-משימה', () => {
    expect(build('transfer-issue', { targetRepo: 'otzaria-library' }, { 'transfer-issue': 'otzaria' })).toMatchObject({ targetRepo: 'otzaria-library', expected: 'otzaria' })
    const clone = build('clone-issue', { targetRepo: 'x', title: 'ת', body: 'ג' }, { 'clone-issue': '2026-01-02T00:00:00Z' })
    expect(clone).toMatchObject({ targetRepo: 'x', title: 'ת', body: 'ג', expected: '2026-01-02T00:00:00Z' })
    expect(build('clone-issue', { targetRepo: 'x' }, {})).not.toHaveProperty('title')
    const split = build('split-issue', { targets: [{ repo: 'a', title: ' ת ', body: undefined }] }, { 'split-issue': 3 })
    expect(split.expected).toBeNull()
    expect(split.targets).toEqual([{ repo: 'a', title: 'ת', body: '' }])
    expect(build('create-subtask', { title: 'ת' }, {})).toMatchObject({ targetRepo: 'otzaria', title: 'ת', expected: null })
  })

  test('בקשת סקירה: רשימת סוקרים נקייה', () => {
    expect(build('request-reviewer', { reviewers: [' dana ', ''] }, { 'request-reviewer': [] }).reviewers).toEqual(['dana'])
  })
})
