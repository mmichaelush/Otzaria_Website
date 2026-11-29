import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  buildMilestoneIndex, compareItemVersions, extractVersion, groupByVersion, productOf, resolveVersion, validateMilestoneMap,
} from './versions.js'

const ver = (repo, title, ctx) => resolveVersion({ repo, milestoneTitle: title }, ctx)
let n = 0
const item = (repo, title, extra = {}, ctx) => ({
  key: `${repo}#${++n}`, repo, priority: null, updatedAt: '2026-01-01T00:00:00Z', version: title ? ver(repo, title, ctx) : null, ...extra,
})
const labels = (groups) => groups.map((g) => `${g.series ?? '-'}:${g.label}`)

test('חילוץ גרסה מכותרת Milestone: v1.10, אוצריא 1.10, 1.10.0-rc.1, גרסה 2', () => {
  const cases = [
    ['v1.10', '1.10.0'],
    ['אוצריא 1.10', '1.10.0'],
    ['1.10.0-rc.1', '1.10.0-rc.1'],
    ['גרסה 2', '2.0.0'],
    ['גירסא 3', '3.0.0'],
    ['Release 1.9.2 (hotfix)', '1.9.2'],
    ['v1.10 beta 2', '1.10.0-beta.2'],
    ['1.10 RC1', '1.10.0-rc.1'],
    ['אוצריא 1.10 בטא', '1.10.0-beta'],
    ['v2', '2.0.0'],
    ['version 4', '4.0.0'],
    ['1.10.0-final', '1.10.0'],
    ['1.10.0+build.5', '1.10.0'],
    ['לגרסה 7', '7.0.0'],
  ]
  for (const [title, canonical] of cases) assert.equal(extractVersion(title)?.canonical, canonical, title)
  assert.equal(extractVersion('v1.10').raw, 'v1.10')
  assert.deepEqual(extractVersion('1.10.0-rc.1').pre, ['rc', 1])
})

test('כותרות שאינן גרסה: null — תאריכים, שנים, ספרינטים, טקסט', () => {
  for (const title of ['Backlog', '29.11.2026', 'Q4 2026', 'ספרינט 3', '2026', 'dev1.10', '', null, undefined, 'גרסה', 'v']) {
    assert.equal(extractVersion(title), null, String(title))
  }
})

test('תאריך לא מסתיר גרסה שאחריו, וקלט עוין (מחרוזות ארוכות של ספרות ונקודות) מעובד מהר', () => {
  assert.equal(extractVersion('נפתח ב-29.11.2026 לקראת גרסה 1.10')?.canonical, '1.10.0')
  assert.equal(extractVersion('1.10.0.3')?.canonical, '1.10.0', 'רכיב רביעי נתעלם ממנו')
  assert.equal(extractVersion('1.10-')?.canonical, '1.10.0')
  assert.equal(extractVersion('v1.10-rc.')?.canonical, '1.10.0-rc')
  for (const hostile of ['1.'.repeat(5000), `${'9'.repeat(5000)}.1`, `1.1-${'a.'.repeat(2000)}`, `v${'1'.repeat(300)}`, ' '.repeat(5000) + '1.2 rc']) {
    const start = performance.now()
    extractVersion(hostile)
    assert.ok(performance.now() - start < 50, 'לא ReDoS')
  }
})

test('1.9 לפני 1.10 בקבוצות — גם כשה-issue של 1.9 חדש יותר', () => {
  const items = [
    item('otzaria', 'v1.10', { updatedAt: '2026-01-01T00:00:00Z' }),
    item('otzaria', 'v1.9', { updatedAt: '2026-11-01T00:00:00Z' }),
    item('otzaria', 'v1.2', { updatedAt: '2026-06-01T00:00:00Z' }),
  ]
  assert.deepEqual(labels(groupByVersion(items)), ['otzaria:1.2.0', 'otzaria:1.9.0', 'otzaria:1.10.0'])
  assert.deepEqual(labels(groupByVersion(items, { direction: 'desc' })), ['otzaria:1.10.0', 'otzaria:1.9.0', 'otzaria:1.2.0'])
})

test('beta/rc: alpha < beta < rc < שחרור; ו-beta.2 < beta.10', () => {
  const items = ['1.10.0', '1.10.0-rc.1', '1.10.0-beta.10', '1.10.0-beta.2', '1.10.0-alpha', '1.10.0-rc.2'].map((t) => item('otzaria', t))
  assert.deepEqual(groupByVersion(items).map((g) => g.label), ['1.10.0-alpha', '1.10.0-beta.2', '1.10.0-beta.10', '1.10.0-rc.1', '1.10.0-rc.2', '1.10.0'])
})

test('אותו מספר גרסה במאגרים שונים = סדרות נפרדות, לא מושוות כסדרה אחת', () => {
  const a = item('otzaria', 'v1.10')
  const b = item('otzaria-library', 'v1.10')
  const c = item('otzaria-library', 'v1.9')
  const groups = groupByVersion([b, a, c])
  assert.equal(groups.length, 3, 'שלוש קבוצות: 1.10 של אוצריא, 1.9 ו-1.10 של הספרייה')
  assert.deepEqual(labels(groups), ['otzaria:1.10.0', 'otzaria-library:1.9.0', 'otzaria-library:1.10.0'])
  assert.deepEqual(groups[0].items, [a])
  assert.ok(compareItemVersions(a.version, b.version) !== 0, 'סדר יציב בין סדרות, אבל לא "שווה"')
  // אותו מספר, אותה סדרה (מאגר) — קבוצה אחת
  assert.equal(groupByVersion([item('otzaria', 'v1.10'), item('otzaria', 'אוצריא 1.10.0')]).length, 1)
})

test('מוצר משותף לכמה מאגרים (products) — סדרה אחת; בלעדיו נפרדים', () => {
  const products = { 'otzaria-linker': 'otzaria', otzaria: 'otzaria' }
  const items = [item('otzaria-linker', 'v1.9', {}, { products }), item('otzaria', 'v1.10', {}, { products })]
  assert.deepEqual(labels(groupByVersion(items)), ['otzaria:1.9.0', 'otzaria:1.10.0'])
  assert.equal(productOf('OtzariaLinker'), 'otzarialinker')
  assert.equal(productOf('x', { x: 'Y' }), 'y')
})

test('פריטים בלי גרסת יעד: קבוצה נפרדת בסוף, בשני כיווני המיון, גם כשהם החדשים ביותר', () => {
  const items = [item('otzaria', null, { updatedAt: '2027-01-01T00:00:00Z' }), item('otzaria', 'v1.2'), item('otzaria', 'Backlog')]
  for (const direction of ['asc', 'desc']) {
    const groups = groupByVersion(items, { direction })
    assert.equal(groups.at(-1).key, 'none')
    assert.equal(groups.at(-1).items.length, 2, 'גם Milestone בלי גרסה ("Backlog") נכנס ל"בלי גרסת יעד"')
    assert.equal(groups.length, 2)
  }
  assert.equal(groupByVersion([item('otzaria', null)]).length, 1)
  assert.deepEqual(groupByVersion([]), [])
})

test('מיון משני בקבוצה: עדיפות (P0 קודם, בלי עדיפות אחרון), אחר כך עדכון אחרון', () => {
  const lo = item('otzaria', 'v1.0', { priority: 'P3', key: 'a#1' })
  const none = item('otzaria', 'v1.0', { priority: null, key: 'a#2' })
  const hiOld = item('otzaria', 'v1.0', { priority: 'P0', updatedAt: '2025-01-01T00:00:00Z', key: 'a#3' })
  const hiNew = item('otzaria', 'v1.0', { priority: 'P0', updatedAt: '2026-05-01T00:00:00Z', key: 'a#4' })
  const [g] = groupByVersion([lo, none, hiOld, hiNew])
  assert.deepEqual(g.items.map((i) => i.key), ['a#4', 'a#3', 'a#1', 'a#2'])
})

test('טבלת מיפוי מאושרת: הקובץ שנשלח ריק ותקין; מיפוי מעביר Milestone לגרסת ארגון משותפת', () => {
  const shipped = JSON.parse(readFileSync(new URL('../../data/workhub/milestone-versions.json', import.meta.url), 'utf8'))
  assert.deepEqual(shipped.mappings, [], 'ריקה כברירת מחדל')
  assert.deepEqual(validateMilestoneMap(shipped), { ok: true, errors: [] })

  const data = {
    mappings: [
      { repo: 'otzaria', milestone: 'אוצריא 1.10', orgVersion: '1.10.0', approvedBy: 'owner', approvedAt: '2026-11-29' },
      { repo: 'otzaria-library', milestone: 'ספרייה 4.1', orgVersion: '1.10.0', approvedBy: 'owner', approvedAt: '2026-11-29' },
      { repo: 'Otzaria_Website', milestone: 'הגרסה הבאה', orgVersion: '1.9', approvedBy: 'owner', approvedAt: '2026-11-29' },
    ],
  }
  assert.ok(validateMilestoneMap(data).ok)
  const ctx = { index: buildMilestoneIndex(data) }
  const a = item('otzaria', 'אוצריא 1.10', {}, ctx)
  const b = item('otzaria-library', 'ספרייה 4.1', {}, ctx)
  const w = item('Otzaria_Website', 'הגרסה הבאה', {}, ctx)
  const unmapped = item('otzaria-library', 'ספרייה 4.2', {}, ctx)
  assert.equal(a.version.orgVersion, '1.10.0')
  assert.equal(w.version.orgVersion, '1.9.0', 'Milestone בלי גרסה בכותרת מקבל גרסה מהמיפוי')
  const groups = groupByVersion([a, b, w, unmapped])
  assert.deepEqual(labels(groups), ['org:1.9.0', 'org:1.10.0', 'otzaria-library:4.2.0'])
  assert.equal(groups[1].items.length, 2, 'שני מאגרים באותה גרסת ארגון — קבוצה אחת')
  // התאמה לא תלוית רישיות ורווחים כפולים
  assert.equal(ctx.index.get('OTZARIA', '  אוצריא   1.10 '), '1.10.0')
})

test('ולידטור: שורה לא מאושרת / גרסה לא תקינה / כפילות / מבנה שגוי — שגיאות בעברית', () => {
  const good = { repo: 'otzaria', milestone: 'm', orgVersion: '1.0.0', approvedBy: 'x', approvedAt: '2026-01-01' }
  const bad = validateMilestoneMap({ mappings: [
    { ...good, approvedBy: '' },
    { ...good, milestone: 'm2', orgVersion: 'abc' },
    { ...good, milestone: 'm3', approvedAt: 'אתמול' },
    good, { ...good, milestone: ' M ' },
    { ...good, repo: 'bad repo!' },
    null,
  ], products: { a: 5 } })
  assert.equal(bad.ok, false)
  assert.ok(bad.errors.some((e) => e.includes('approvedBy')))
  assert.ok(bad.errors.some((e) => e.includes('orgVersion')))
  assert.ok(bad.errors.some((e) => e.includes('approvedAt')))
  assert.ok(bad.errors.some((e) => e.includes('כפילות')))
  assert.ok(bad.errors.some((e) => e.includes('מאגר')))
  assert.ok(bad.errors.some((e) => e.includes('products')))
  assert.equal(validateMilestoneMap(null).ok, false)
  assert.equal(validateMilestoneMap({}).ok, false)
  // שורה לא מאושרת לא נכנסת לאינדקס גם אם הוטענה
  assert.equal(buildMilestoneIndex({ mappings: [{ ...good, approvedBy: '' }] }).size, 0)
})
