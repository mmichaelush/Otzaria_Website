import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseWorkQuery } from './request.js'

const q = (s) => parseWorkQuery(new URLSearchParams(s))

test('ברירות מחדל: issues, open, בלי מאגרים (= הפעילים), בלי סמן וללא רענון', () => {
  assert.deepEqual(q(''), { ok: true, value: { kind: 'issues', state: 'open', repos: [], cursor: null, refresh: false } })
})

test('פרמטרים תקינים: repos מופרד בפסיקים וגם חוזר, כפילויות מוסרות, * ו-refresh=1', () => {
  const r = q('kind=prs&state=all&repos=a,b&repos=b,c&cursor=abc_-123&refresh=1')
  assert.deepEqual(r.value, { kind: 'prs', state: 'all', repos: ['a', 'b', 'c'], cursor: 'abc_-123', refresh: true })
  assert.deepEqual(q('repos=*').value.repos, ['*'])
  assert.equal(q('refresh=true').value.refresh, false, 'רק 1')
})

test('פרמטרים לא תקינים: 400 בעברית', () => {
  for (const [s, code] of [['kind=x', 'bad_kind'], ['state=x', 'bad_state'], ['repos=a b', 'bad_repos'], ['repos=../x', 'bad_repos'], ['repos=' + 'x'.repeat(101), 'bad_repos'], ['cursor=', 'bad_cursor'], ['cursor=' + 'x'.repeat(20000), 'bad_cursor']]) {
    const r = q(s)
    assert.equal(r.ok, false, s)
    assert.deepEqual([r.status, r.error, /[א-ת]/.test(r.message)], [400, code, true], s)
  }
  const many = Array.from({ length: 300 }, (_, i) => `r${i}`).join(',')
  assert.equal(q(`repos=${many}`).error, 'too_many_repos')
})
