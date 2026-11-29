import { test } from 'node:test'
import assert from 'node:assert/strict'
import { compareSemver, formatSemver, isPrerelease, parseSemver } from './semver.js'

const sortVersions = (list) => [...list].sort(compareSemver)

test('1.9 קטן מ-1.10 (השוואה מספרית, לא מחרוזתית) — ואותו דבר ל-1.2 מול 1.10 ו-2 מול 10', () => {
  assert.ok(compareSemver('1.9', '1.10') < 0)
  assert.ok(compareSemver('1.10', '1.9') > 0)
  assert.ok(compareSemver('1.9.9', '1.10.0') < 0)
  assert.ok(compareSemver('1.2', '1.10') < 0)
  assert.ok(compareSemver('2', '10') < 0)
  assert.deepEqual(sortVersions(['1.10', '1.9', '1.2', '1.11', '1.1']), ['1.1', '1.2', '1.9', '1.10', '1.11'])
})

test('רכיבים חסרים הם 0: "1.10" = "1.10.0", "2" = "2.0.0", ותחילית v מותרת', () => {
  assert.equal(compareSemver('1.10', '1.10.0'), 0)
  assert.equal(compareSemver('2', 'v2.0.0'), 0)
  assert.deepEqual(parseSemver('v1.10'), { major: 1, minor: 10, patch: 0, pre: [] })
  assert.equal(formatSemver(parseSemver('V3')), '3.0.0')
})

test('מטא-דאטה של בנייה מתעלמים ממנה', () => {
  assert.equal(compareSemver('1.0.0+build.1', '1.0.0+build.99'), 0)
  assert.equal(compareSemver('1.0.0-rc.1+a', '1.0.0-rc.1'), 0)
  assert.equal(formatSemver(parseSemver('1.2.3+sha.abcdef')), '1.2.3')
})

test('pre-release: alpha < beta < rc < שחרור; ו-rc.2 < rc.10', () => {
  const order = ['1.10.0-alpha.1', '1.10.0-alpha.2', '1.10.0-beta.1', '1.10.0-beta.2', '1.10.0-beta.11', '1.10.0-rc.1', '1.10.0-rc.2', '1.10.0-rc.10', '1.10.0']
  assert.deepEqual(sortVersions([...order].reverse()), order)
  assert.deepEqual(sortVersions([order[3], order[8], order[0], order[6], order[1], order[5], order[2], order[7], order[4]]), order)
  assert.ok(compareSemver('1.0.0-rc.1', '1.0.0') < 0)
  assert.ok(compareSemver('1.0.0', '1.0.1-alpha') < 0, 'pre-release של 1.0.1 עדיין אחרי 1.0.0')
})

test('כתיבים שקולים: rc1 = rc.1 = RC-1, ושלב לא מוכר אחרי השלבים הידועים', () => {
  assert.equal(compareSemver('1.0.0-rc1', '1.0.0-rc.1'), 0)
  assert.equal(compareSemver('1.0.0-RC-1', '1.0.0-rc.1'), 0)
  assert.deepEqual(parseSemver('1.0.0-rc1').pre, ['rc', 1])
  assert.ok(compareSemver('1.0.0-dev', '1.0.0-alpha') < 0)
  assert.ok(compareSemver('1.0.0-rc.5', '1.0.0-zzz') < 0)
  assert.ok(compareSemver('1.0.0-rc', '1.0.0-rc.1') < 0, 'פחות מזהים = קטן')
  assert.ok(compareSemver('1.0.0-1', '1.0.0-alpha') < 0, 'מזהה מספרי קטן מטקסטואלי')
  assert.ok(isPrerelease(parseSemver('1.0.0-beta')) && !isPrerelease(parseSemver('1.0.0')))
})

test('קלט לא תקין: null, ואחרי כל גרסה תקינה בהשוואה', () => {
  for (const bad of ['', 'abc', '1.2.3.4', '1..2', '-1', '1.x', '1.2.3-', null, undefined, 5, '1234567890.0']) assert.equal(parseSemver(bad), null, String(bad))
  assert.ok(compareSemver('garbage', '0.0.1') > 0)
  assert.ok(compareSemver('0.0.1', 'garbage') < 0)
  assert.equal(compareSemver('x', 'y'), 0)
  assert.equal(Object.hasOwn(parseSemver('1.0.0-constructor'), 'pre'), true, 'שם שלב כשם מאפיין של Object לא קורס')
  assert.ok(compareSemver('1.0.0-constructor', '1.0.0-rc.1') > 0)
})
