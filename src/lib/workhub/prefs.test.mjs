import { test } from 'node:test'
import assert from 'node:assert/strict'
import { PREFS_LIMITS, emptyPrefs, sanitizePrefs } from './prefs.js'

const view = { id: 'view_abc123', name: 'שלי', kind: 'issues', query: 'r=otzaria&junk=1' }
const group = { id: 'grp_abc123', name: 'הליבה', repos: ['otzaria', 'otzaria-library', 'OTZARIA'] }

test('העדפות ריקות / חלקיות — ברירות מחדל', () => {
  assert.deepEqual(sanitizePrefs({}), { ok: true, value: emptyPrefs() })
  assert.deepEqual(sanitizePrefs({ favorites: ['otzaria'] }).value.favorites, ['otzaria'])
})

test('קלט תקין: נשמר בצורה קנונית, כפילויות מוסרות, שדות לא מוכרים נזרקים', () => {
  const r = sanitizePrefs({
    favorites: ['otzaria', 'Otzaria', 'bidi'], repoGroups: [group], savedViews: [view], lastFilter: { kind: 'prs', query: 'st=all&x=1' },
    userId: 'attacker', isAdmin: true, rev: 99,
  })
  assert.ok(r.ok, JSON.stringify(r))
  assert.deepEqual(r.value, {
    favorites: ['otzaria', 'bidi'],
    repoGroups: [{ id: 'grp_abc123', name: 'הליבה', repos: ['otzaria', 'otzaria-library'] }],
    savedViews: [{ id: 'view_abc123', name: 'שלי', kind: 'issues', query: 'r=otzaria' }],
    lastFilter: { kind: 'prs', query: 'st=all' },
  })
  assert.ok(!('userId' in r.value) && !('isAdmin' in r.value) && !('rev' in r.value))
})

test('קלט שגוי: הודעות בעברית, ללא שמירה חלקית', () => {
  const bad = (input) => sanitizePrefs(input)
  for (const input of [null, [], 'x', 5]) assert.equal(bad(input).ok, false)
  const cases = [
    [{ favorites: 'otzaria' }, 'מועדפים'],
    [{ favorites: ['bad name!'] }, 'מועדפים'],
    [{ favorites: Array.from({ length: PREFS_LIMITS.favorites + 1 }, (_, i) => `r${i}`) }, 'עד'],
    [{ repoGroups: [{ id: 'x', name: 'a', repos: [] }] }, 'מזהה'],
    [{ repoGroups: [{ ...group, name: '' }] }, 'שם'],
    [{ repoGroups: [group, group] }, 'כפול'],
    [{ repoGroups: Array.from({ length: PREFS_LIMITS.repoGroups + 1 }, (_, i) => ({ id: `grp_${i}abcd`, name: 'x', repos: [] })) }, 'עד'],
    [{ repoGroups: [{ ...group, repos: Array.from({ length: PREFS_LIMITS.repoGroupRepos + 1 }, (_, i) => `r${i}`) }] }, 'עד'],
    [{ savedViews: [{ ...view, kind: 'zzz' }] }, 'סוג'],
    [{ savedViews: [view, view] }, 'כפול'],
    [{ savedViews: Array.from({ length: PREFS_LIMITS.savedViews + 1 }, (_, i) => ({ ...view, id: `view_${i}abcd` })) }, 'עד'],
    [{ lastFilter: { kind: 'x', query: '' } }, 'הסינון'],
    [{ lastFilter: 'r=a' }, 'הסינון'],
  ]
  for (const [input, fragment] of cases) {
    const r = bad(input)
    assert.equal(r.ok, false, JSON.stringify(input).slice(0, 80))
    assert.ok(r.errors.some((e) => e.includes(fragment) && /[א-ת]/.test(e)), `${fragment}: ${r.errors}`)
  }
})

test('תקרת גודל כוללת', () => {
  const huge = { favorites: [], repoGroups: [], savedViews: [], lastFilter: null, padding: 'x'.repeat(PREFS_LIMITS.maxBytes + 10) }
  assert.deepEqual(sanitizePrefs(huge), { ok: false, errors: ['ההעדפות גדולות מדי.'] })
})
