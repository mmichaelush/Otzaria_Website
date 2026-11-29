/**
 * סכמת הכללים, קובץ ברירת המחדל (rules.default.json: הכול כבוי, שמות בעברית), הדגלים והמפתחות.
 * הרצה: npm run test:node
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { compareRules, rulesVersion, validateRule, validateRuleset } from './schema.js'
import { bulkSecret, canWrite, flagsSnapshot, isEffectiveDryRun, isKillSwitchOn, isWorkrulesDryRun, isWorkrulesEnabled, maxDepth } from './flags.js'
import { checkLoop, detectRuleCause, parseRuleMarker, ruleMarker, stageWriteKey } from './keys.js'
import { createMemoryRuleLedger } from './ledger.js'
import { PROJECT_AREAS } from '../devhub/projectFields.js'

const defaults = JSON.parse(readFileSync(new URL('./rules.default.json', import.meta.url), 'utf8'))
const good = () => ({ id: 'r-1', nameHe: 'שם', descriptionHe: 'תיאור', priority: 1, enabled: false, dryRun: true, appliesTo: 'new-only', conditions: { repo: 'otzaria' }, actions: [{ type: 'set-area', value: 'חיפוש' }] })

test('rules.default.json: תקין, כל הכללים כבויים ו-dryRun, שמות ותיאורים בעברית, id ייחודי', () => {
  const v = validateRuleset(defaults)
  assert.deepEqual(v.errors, [])
  assert.equal(v.ok, true)
  assert.ok(defaults.rules.length >= 5)
  for (const r of defaults.rules) {
    assert.equal(r.enabled, false, `${r.id} חייב להיות כבוי כברירת מחדל`)
    assert.equal(r.dryRun, true, `${r.id} חייב להיות dryRun`)
    assert.match(r.nameHe, /[֐-׿]/)
    assert.match(r.descriptionHe, /[֐-׿]/)
  }
  assert.equal(new Set(defaults.rules.map((r) => r.id)).size, defaults.rules.length)
  assert.ok(defaults.rules.some((r) => r.appliesTo === 'existing'), 'יש דוגמה לכלל שמיועד לפעולת כמות')
  for (const r of defaults.rules) for (const a of r.actions) if (a.type === 'set-area') assert.ok(PROJECT_AREAS.includes(a.value))
})

test('כלל תקין עובר; כל שדה שגוי מדווח בעברית', () => {
  assert.deepEqual(validateRule(good()), [])
  const bad = (patch, re) => { const e = validateRule({ ...good(), ...patch }); assert.ok(e.some((m) => re.test(m)), `${JSON.stringify(patch)} → ${e.join(' | ')}`) }
  bad({ id: 'Bad Id' }, /id/)
  bad({ nameHe: 'only english' }, /nameHe/)
  bad({ descriptionHe: '' }, /descriptionHe/)
  bad({ priority: -1 }, /priority/)
  bad({ priority: 1.5 }, /priority/)
  bad({ enabled: 'yes' }, /enabled/)
  bad({ dryRun: undefined }, /dryRun/)
  bad({ appliesTo: 'all' }, /appliesTo/)
  bad({ conditions: {} }, /לפחות תנאי אחד/)
  bad({ conditions: { nope: 1 } }, /תנאי לא מוכר/)
  bad({ conditions: { area: 'לא קיים' } }, /תחום לא מוכר/)
  bad({ conditions: { labels: { all: [] } } }, /labels\.all/)
  bad({ conditions: { labels: { bogus: ['x'] } } }, /מפתח לא מוכר/)
  bad({ conditions: { repoLabel: { repo: 'a' } } }, /repoLabel/)
  bad({ conditions: { reportSource: 'tv' } }, /מקור לא מוכר/)
  bad({ conditions: { issueType: 'Epic' } }, /סוג לא מוכר/)
  bad({ actions: [] }, /actions/)
  bad({ actions: [{ type: 'delete-issue' }] }, /סוג פעולה לא מוכר/)
  bad({ actions: [{ type: 'set-priority', value: 'P0' }] }, /עדיפות לא מוכרת/)
  bad({ actions: [{ type: 'assign-developer', login: 'bad login' }] }, /login/)
  bad({ actions: [{ type: 'add-label', label: 'a,b' }] }, /תווית/)
  bad({ extra: 1 }, /שדות לא מוכרים/)
})

test('ניתוב אינו שיוך בסכמה: route-to-maintainer עם login/assignee נדחה; set-work-stage רק לשלבים לפני עבודה', () => {
  assert.ok(validateRule({ ...good(), actions: [{ type: 'route-to-maintainer', login: 'dev-a' }] }).some((e) => /ניתוב אינו שיוך/.test(e)))
  assert.deepEqual(validateRule({ ...good(), actions: [{ type: 'route-to-maintainer', maintainers: ['maint-a'] }] }), [])
  for (const stage of ['merged_awaiting_release', 'done', 'in_review', 'assigned']) {
    assert.ok(validateRule({ ...good(), actions: [{ type: 'set-work-stage', value: stage }] }).length > 0, stage)
  }
  assert.deepEqual(validateRule({ ...good(), actions: [{ type: 'set-work-stage', value: 'ready_for_dev' }] }), [])
})

test('ruleset: id כפול נדחה; שוויון priority — אזהרה; גרסה לא תקינה נדחית; rulesVersion יציב ותלוי בתוכן', () => {
  const dup = validateRuleset({ version: 1, rules: [good(), good()] })
  assert.ok(dup.errors.some((e) => /id כפול/.test(e)))
  const tie = validateRuleset({ version: 1, rules: [good(), { ...good(), id: 'r-2' }] })
  assert.equal(tie.ok, true)
  assert.match(tie.warnings[0], /שוויון בעדיפות 1/)
  assert.equal(validateRuleset({ version: 0, rules: [] }).ok, false)
  assert.equal(validateRuleset(null).ok, false)
  assert.equal(validateRuleset({ version: 1 }).ok, false)
  const a = rulesVersion(defaults)
  assert.equal(a, rulesVersion(JSON.parse(JSON.stringify(defaults))))
  const changed = JSON.parse(JSON.stringify(defaults)); changed.rules[0].priority += 1
  assert.notEqual(rulesVersion(changed), a)
  assert.match(a, /^[0-9a-f]{16}$/)
  assert.deepEqual([{ id: 'b', priority: 2 }, { id: 'a', priority: 2 }, { id: 'z', priority: 1 }].sort(compareRules).map((r) => r.id), ['z', 'a', 'b'])
})

test('דגלים: הכול כבוי ו-dry-run דלוק כברירת מחדל; מתג כיבוי נכשל בבטוח; כתיבה רק כששני ה-dry-run כבויים', () => {
  assert.equal(isWorkrulesEnabled({}), false)
  assert.equal(isWorkrulesEnabled({ DEVELOPER_HUB_WORKRULES_ENABLED: '1' }), false, 'צריך גם את מתג האזור')
  assert.equal(isWorkrulesEnabled({ DEVELOPER_HUB_ENABLED: '1', DEVELOPER_HUB_WORKRULES_ENABLED: '1' }), true)
  assert.equal(isKillSwitchOn({}), false)
  for (const v of ['1', 'true', 'yes', 'on', 'whatever']) assert.equal(isKillSwitchOn({ DEVELOPER_HUB_WORKRULES_KILL: v }), true, v)
  for (const v of ['0', 'false', 'off', 'no', '']) assert.equal(isKillSwitchOn({ DEVELOPER_HUB_WORKRULES_KILL: v }), false, v)
  assert.equal(isWorkrulesDryRun({}), true)
  assert.equal(isWorkrulesDryRun({ DEVELOPER_HUB_WORKRULES_DRY_RUN: 'maybe' }), true)
  assert.equal(isWorkrulesDryRun({ DEVELOPER_HUB_WORKRULES_DRY_RUN: '0' }), false)
  assert.equal(isEffectiveDryRun({ DEVELOPER_HUB_WORKRULES_DRY_RUN: '0' }), true, 'dry-run של חבילת הפעולות עדיין פועל')
  const live = { DEVELOPER_HUB_ENABLED: '1', DEVELOPER_HUB_ACTIONS_ENABLED: '1', DEVELOPER_HUB_WORKRULES_DRY_RUN: '0', DEVELOPER_HUB_ACTIONS_DRY_RUN: '0', GITHUB_DEVHUB_ACTIONS_TOKEN: 'tok' }
  assert.equal(canWrite(live), true)
  assert.equal(canWrite({ ...live, DEVELOPER_HUB_WORKRULES_KILL: '1' }), false)
  assert.equal(canWrite({ ...live, GITHUB_DEVHUB_ACTIONS_TOKEN: '' }), false)
  assert.equal(canWrite({ ...live, DEVELOPER_HUB_ACTIONS_DRY_RUN: '1' }), false)
  assert.equal(canWrite({ ...live, DEVELOPER_HUB_ACTIONS_ENABLED: '0' }), false)
  assert.equal(maxDepth({}), 1)
  assert.equal(maxDepth({ DEVELOPER_HUB_WORKRULES_MAX_DEPTH: '9' }), 3)
  assert.equal(maxDepth({ DEVELOPER_HUB_WORKRULES_MAX_DEPTH: '0' }), 1)
  assert.equal(bulkSecret({}), null)
  const snap = flagsSnapshot(live)
  assert.ok(!JSON.stringify(snap).includes('tok'), 'תמונת הדגלים לא כוללת ערכי סוד')
})

test('סימון מקור: marker נוצר ומפוענח; אירוע מחשבון המערכת / עם marker / שנרשם ב-ledger — מזוהה כנגרם בידי כלל', async () => {
  const marker = ruleMarker('ab'.repeat(16), 1)
  assert.deepEqual(parseRuleMarker(`טקסט ${marker} עוד`), { key: 'ab'.repeat(16), depth: 1 })
  assert.equal(parseRuleMarker('בלי סימון'), null)
  assert.equal(parseRuleMarker('<!-- otzaria-workrules:v1 key=zz depth=1 -->'), null)
  assert.equal((await detectRuleCause({ actor: 'Otzaria-Bot' }, { ownLogins: ['otzaria-bot'] })).via, 'own-login')
  assert.equal((await detectRuleCause({ body: marker })).via, 'marker')
  assert.deepEqual(await detectRuleCause({ actor: 'human', body: 'hi' }, { ownLogins: ['otzaria-bot'] }), { caused: false, depth: 0 })
  const ledger = createMemoryRuleLedger()
  await ledger.claim({ key: 'k1', ruleId: 'r', nodeId: 'N1', actionType: 'add-label', value: 'x' })
  await ledger.finish('k1', { state: 'applied' })
  assert.equal((await detectRuleCause({ nodeId: 'N1', type: 'add-label', value: 'x' }, { ledger })).via, 'ledger')
  assert.equal((await detectRuleCause({ nodeId: 'N1', type: 'add-label', value: 'other' }, { ledger })).caused, false)
  assert.equal((await detectRuleCause({ nodeId: 'N2', type: 'add-label', value: 'x' }, { ledger })).caused, false)
  assert.deepEqual(checkLoop({}), { allowed: true, depth: 0 })
  assert.equal(checkLoop({ cause: { source: 'workrules', depth: 1 }, maxDepth: 1 }).allowed, false)
  assert.notEqual(stageWriteKey({ nodeId: 'N', field: 'status', value: 'בסקירה', basis: 'a' }), stageWriteKey({ nodeId: 'N', field: 'status', value: 'בסקירה', basis: 'b' }))
})
