/**
 * זהות GitHub של הצופה לפי המזהה המספרי היציב ולא לפי ה-login ששמור במסד (identity.js).
 * ה-login ב-GitHub ניתן לשינוי, והשם הישן משתחרר ויכול להיתפס בידי אדם אחר; שאילתות החיפוש
 * (assignee/author/review-requested) ובדיקת ההרשאה למאגרים פרטיים חייבות לרוץ על ה-login הנוכחי של אותו id.
 * הרצה: npm run test:node
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as identity from './identity.js'
import { createFakeGithub } from './testing/fakeGithub.js'

const stored = async () => ({ id: 7, login: 'old-name' })

test('אחרי שינוי שם משתמש ב-GitHub: משתמשים ב-login הנוכחי של אותו id, לא בשם השמור', async () => {
  const gh = createFakeGithub({ status: { '/user/7': { status: 200, data: { id: 7, login: 'new-name' } } } })
  const got = await identity.getViewerGithubIdentity(
    { id: 'u1' },
    { resolve: stored, currentLogin: (id) => identity.resolveGithubLoginById(gh, id) },
  )
  assert.deepEqual(got, { id: 7, login: 'new-name' })
})

test('החשבון נמחק או לא נמצא לפי ה-id: אין זהות (נכשל סגור), גם אם נשמר login', async () => {
  const gh = createFakeGithub({ status: {} })
  const got = await identity.getViewerGithubIdentity(
    { id: 'u1' },
    { resolve: stored, currentLogin: (id) => identity.resolveGithubLoginById(gh, id) },
  )
  assert.equal(got, null)
})

test('כשל בפנייה ל-GitHub (מגבלת קצב, רשת): אין זהות ולא קורסים, ולא חוזרים לשם השמור', async () => {
  const got = await identity.getViewerGithubIdentity(
    { id: 'u1' },
    { resolve: stored, currentLogin: async () => { throw new Error('rate limit') } },
  )
  assert.equal(got, null)
})

test('resolveGithubLoginById: מחזיר login רק כשהתשובה היא של אותו id ושם תקין', async () => {
  const ok = createFakeGithub({ status: { '/user/7': { status: 200, data: { id: 7, login: 'dev-a' } } } })
  assert.equal(await identity.resolveGithubLoginById(ok, 7), 'dev-a')
  assert.deepEqual(ok.calls.map((c) => c.path), ['/user/7'])

  const otherId = createFakeGithub({ status: { '/user/7': { status: 200, data: { id: 8, login: 'dev-b' } } } })
  assert.equal(await identity.resolveGithubLoginById(otherId, 7), null)

  const badLogin = createFakeGithub({ status: { '/user/7': { status: 200, data: { id: 7, login: 'a b' } } } })
  assert.equal(await identity.resolveGithubLoginById(badLogin, 7), null)

  const gone = createFakeGithub({ status: { '/user/7': { status: 404, data: null } } })
  assert.equal(await identity.resolveGithubLoginById(gone, 7), null)
})

test('resolveGithubLoginById: id לא תקין לא יוצר פנייה לרשת ולא נכנס לנתיב', async () => {
  const gh = createFakeGithub({ status: {} })
  for (const bad of [0, -1, 1.5, NaN, '7', '7/../../orgs', null, undefined, Number.MAX_SAFE_INTEGER + 2]) {
    assert.equal(await identity.resolveGithubLoginById(gh, bad), null)
  }
  assert.equal(gh.calls.length, 0)
})
