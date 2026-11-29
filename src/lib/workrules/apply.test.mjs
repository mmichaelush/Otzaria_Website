/**
 * נתיב הכתיבה (apply.js) ופעולת הכמות (bulk.js): כיבוי, dry-run, claim אטומי, כשל ודאי מול לא-ודאי, קצב, תצוגה מקדימה
 * ואסימון אישור. submit מדומה (במקום handleDevhubAction) — אין רשת ואין כתיבה אמיתית. הרצה: npm run test:node
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { applyWrites, writesFromActions } from './apply.js'
import { BULK_DEFAULTS, confirmBulk, planBulk, verifyBulkToken } from './bulk.js'
import { evaluateRules } from './engine.js'
import { createMemoryRuleLedger } from './ledger.js'

const NOW = Date.parse('2026-11-29T12:00:00Z')
const iso = (o = 0) => new Date(NOW + o).toISOString()
const item = (n, o = {}) => ({ kind: 'issue', key: `otzaria#${n}`, nodeId: `I_${n}`, repo: 'otzaria', number: n, state: 'open', labels: [], assignees: [], status: null, area: null, priority: null,
  source: 'human', createdAt: iso(-86_400_000 * 30), fetchedAt: iso(-1000), history: [], ...o })
const rule = (o = {}) => ({ id: 'ex-area', nameHe: 'כלל', descriptionHe: 'תיאור', priority: 10, enabled: true, dryRun: false, appliesTo: 'existing', conditions: { repo: 'otzaria' }, actions: [{ type: 'set-area', value: 'חיפוש' }], ...o })
const LIVE = { dryRun: false, killSwitch: false, maxDepth: 1 }

async function writesFor(n = 1, flags = LIVE, over = {}) {
  const out = []
  for (let i = 1; i <= n; i += 1) {
    const r = await evaluateRules(item(i), { rules: [rule(over.rule)], mode: 'existing', bulk: true, now: NOW, flags, rulesVersion: 'rv' })
    out.push(...writesFromActions(r))
  }
  return out
}
const ok = (result = 'done') => ({ status: 200, body: { ok: true, result, message: 'בוצע.' } })

test('מתג כיבוי: סירוב מוחלט — שום claim ושום submit', async () => {
  const ledger = createMemoryRuleLedger({ now: () => NOW })
  let calls = 0
  const r = await applyWrites({ writes: await writesFor(2), submit: async () => { calls += 1; return ok() }, ledger, flags: { ...LIVE, killSwitch: true }, mode: 'existing', bulkConfirmed: true })
  assert.deepEqual([r.ok, r.refused, calls], [false, 'kill-switch', 0])
  assert.equal(r.log[0].outcome, 'blocked')
})

test('dry-run (ברירת מחדל): בלי claim ובלי submit; עם verifyWithHandler — submit מקבל dryRun:true בלבד', async () => {
  const ledger = createMemoryRuleLedger({ now: () => NOW })
  const writes = await writesFor(2)
  const bodies = []
  const submit = async (b) => { bodies.push(b); return { status: 200, body: { ok: true, result: 'dry-run' } } }
  const plain = await applyWrites({ writes, submit, ledger, flags: {}, mode: 'existing', bulkConfirmed: true })
  assert.deepEqual([plain.ok, plain.dryRun, bodies.length, plain.results.map((x) => x.outcome)], [true, true, 0, ['planned', 'planned']])
  assert.equal(await ledger.get(writes[0].idempotencyKey), null, 'dry-run לא כותב ל-ledger')
  const verified = await applyWrites({ writes, submit, ledger, flags: {}, mode: 'existing', bulkConfirmed: true, verifyWithHandler: true })
  assert.equal(bodies.length, 2)
  assert.ok(bodies.every((b) => b.dryRun === true && b.idempotencyKey === undefined))
  assert.equal(verified.results[0].outcome, 'dry-run')
})

test('mode existing בלי אישור כמות — סירוב; כתיבה בפועל בלי ledger — סירוב; בלי submit — סירוב', async () => {
  const writes = await writesFor(1)
  const submit = async () => ok()
  assert.equal((await applyWrites({ writes, submit, ledger: createMemoryRuleLedger(), flags: LIVE, mode: 'existing' })).refused, 'bulk-confirmation-required')
  assert.equal((await applyWrites({ writes, submit, ledger: null, flags: LIVE, mode: 'existing', bulkConfirmed: true })).refused, 'ledger-required')
  assert.equal((await applyWrites({ writes, submit: null, ledger: createMemoryRuleLedger(), flags: LIVE, mode: 'existing', bulkConfirmed: true })).refused, 'submit-missing')
})

test('כתיבה: claim לפני submit, finish אחרי הצלחה; ריצה שנייה (או תהליך אחר עם אותו ledger) לא כותבת שוב', async () => {
  const ledger = createMemoryRuleLedger({ now: () => NOW })
  const writes = await writesFor(2)
  const sent = []
  const submit = async (b) => { sent.push(b); assert.equal((await ledger.get(b.idempotencyKey)).state, 'claimed', 'claim נרשם לפני השליחה'); return ok() }
  const r = await applyWrites({ writes, submit, ledger, flags: LIVE, mode: 'existing', bulkConfirmed: true })
  assert.deepEqual(r.results.map((x) => x.outcome), ['applied', 'applied'])
  assert.ok(sent.every((b) => b.dryRun === false && /^[0-9a-f]{32}$/.test(b.idempotencyKey) && b.action === 'set-area'))
  assert.equal((await ledger.get(writes[0].idempotencyKey)).state, 'applied')
  const again = await applyWrites({ writes, submit, ledger, flags: LIVE, mode: 'existing', bulkConfirmed: true })
  assert.deepEqual(again.results.map((x) => x.code), ['already-claimed', 'already-claimed'])
  assert.equal(sent.length, 2)
})

test('כלל שמוגדר dryRun לא נכתב גם כשה-dry-run הגלובלי כבוי', async () => {
  const writes = await writesFor(1, LIVE, { rule: { dryRun: true } })
  const sent = []
  const r = await applyWrites({ writes, submit: async (b) => { sent.push(b); return ok() }, ledger: createMemoryRuleLedger(), flags: LIVE, mode: 'existing', bulkConfirmed: true })
  assert.deepEqual([r.results[0].code, sent.length], ['rule-dry-run', 0])
})

test('שני מפתחים/תהליכים בו-זמנית: claim אטומי — בדיוק אחד כותב', async () => {
  const ledger = createMemoryRuleLedger({ now: () => NOW })
  const writes = await writesFor(1)
  let sends = 0
  const submit = async () => { sends += 1; await new Promise((r) => setTimeout(r, 5)); return ok() }
  const [a, b] = await Promise.all([1, 2].map(() => applyWrites({ writes, submit, ledger, flags: LIVE, mode: 'existing', bulkConfirmed: true })))
  assert.equal(sends, 1)
  assert.deepEqual([a.results[0].outcome, b.results[0].outcome].sort(), ['applied', 'skipped'])
})

test('כשל ודאי (409 שונה בידי מישהו אחר / 403 הרשאה) משחרר את ה-claim וממשיך; noop נחשב בוצע', async () => {
  const ledger = createMemoryRuleLedger({ now: () => NOW })
  const writes = await writesFor(3)
  const replies = [{ status: 409, body: { ok: false, error: 'conflict', message: 'שונה' } }, { status: 403, body: { ok: false, error: 'github_permission' } }, ok('noop')]
  const r = await applyWrites({ writes, submit: async () => replies.shift(), ledger, flags: LIVE, mode: 'existing', bulkConfirmed: true })
  assert.deepEqual(r.results.map((x) => x.outcome), ['rejected', 'rejected', 'noop'])
  assert.equal(r.halted, false)
  assert.equal(await ledger.get(writes[0].idempotencyKey), null, 'ניתן לנסות שוב אחרי כשל ודאי')
  assert.equal((await ledger.get(writes[2].idempotencyKey)).state, 'applied')
  assert.deepEqual(r.log.map((l) => l.outcome), ['conflict', 'blocked', 'noop'])
})

test('כשל לא-ודאי (5xx, execution_unknown, חריגה): עוצרים הכול, ה-claim נשאר "uncertain" ואינו מתאפשר מחדש', async () => {
  for (const reply of [{ status: 502, body: { ok: false, error: 'execution_unknown' } }, { status: 500, body: {} }, 'throw']) {
    const ledger = createMemoryRuleLedger({ now: () => NOW })
    const writes = await writesFor(3)
    let n = 0
    const submit = async () => { n += 1; if (reply === 'throw') throw new Error('socket hang up'); return reply }
    const r = await applyWrites({ writes, submit, ledger, flags: LIVE, mode: 'existing', bulkConfirmed: true })
    assert.deepEqual([r.halted, n, r.results.length, r.results[0].outcome], [true, 1, 1, 'uncertain'])
    assert.equal((await ledger.get(writes[0].idempotencyKey)).state, 'uncertain')
    assert.equal((await ledger.claim({ key: writes[0].idempotencyKey, ruleId: 'x', nodeId: 'I_1', actionType: 'set-area' })).claimed, false)
  }
})

test('מגבלת קצב: עוצרים, ה-claim משוחרר (לא נכתב דבר)', async () => {
  const ledger = createMemoryRuleLedger({ now: () => NOW })
  const writes = await writesFor(2)
  const r = await applyWrites({ writes, submit: async () => ({ status: 429, body: { ok: false, error: 'github_rate-limit' } }), ledger, flags: LIVE, mode: 'existing', bulkConfirmed: true })
  assert.deepEqual([r.halted, r.results.length, r.results[0].outcome], [true, 1, 'rate-limited'])
  assert.equal(await ledger.get(writes[0].idempotencyKey), null)
})

test('קצב: מרווח בין אצוות (לא בתוכן), גודל אצווה נשמר', async () => {
  const sleeps = []
  const writes = await writesFor(5)
  await applyWrites({ writes, submit: async () => ok(), ledger: createMemoryRuleLedger({ now: () => NOW }), flags: LIVE, mode: 'existing', bulkConfirmed: true, batchSize: 2, paceMs: 1500, writeGapMs: 10, sleep: async (ms) => { sleeps.push(ms) } })
  assert.deepEqual(sleeps.filter((m) => m === 1500), [1500, 1500], '3 אצוות = 2 הפסקות')
  assert.equal(sleeps.filter((m) => m === 10).length, 5)
})

// ===================== פעולת כמות: תצוגה מקדימה ואסימון =====================
const SECRET = 'test-bulk-secret'
const inventory = (n) => Array.from({ length: n }, (_, i) => item(i + 1))
const bulkArgs = (items, over = {}) => ({ items, rules: [rule()], ctx: { rulesVersion: 'rv1', flags: LIVE }, secret: SECRET, now: NOW, batchSize: 2, paceMs: 1500, ...over })

test('תכנון כמות: אצוות לפי גודל, מרווח, הערכת זמן, תצוגה לכל פריט — ובלי שום כתיבה', async () => {
  const plan = await planBulk(bulkArgs(inventory(5)))
  assert.deepEqual([plan.mode, plan.writes, plan.itemsWithWrites, plan.batches.length, plan.batchSize, plan.paceMs, plan.estimatedMs, plan.requiresConfirmation, plan.confirmable], ['existing', 5, 5, 3, 2, 1500, 3000, true, true])
  assert.deepEqual(plan.batches.map((b) => b.items.length), [2, 2, 1])
  assert.equal(plan.preview.length, 5)
  assert.equal(plan.preview[0].writes[0].request.action, 'set-area')
  assert.match(plan.token, /^\d+\.[0-9a-f]{64}$/)
  assert.ok(!JSON.stringify(plan).includes(SECRET))
})

test('תכנון כמות: גודל אצווה ומרווח חסומים בגבולות; כללי new-only אינם חלים; כללים כבויים אינם חלים; פריט סגור מדולג', async () => {
  const big = await planBulk(bulkArgs(inventory(2), { batchSize: 9999, paceMs: 1 }))
  assert.deepEqual([big.batchSize, big.paceMs], [BULK_DEFAULTS.maxBatchSize, BULK_DEFAULTS.minPaceMs])
  assert.equal((await planBulk(bulkArgs(inventory(2), { rules: [rule({ appliesTo: 'new-only' })] }))).writes, 0)
  assert.equal((await planBulk(bulkArgs(inventory(2), { rules: [rule({ enabled: false })] }))).writes, 0)
  const withClosed = await planBulk(bulkArgs([item(1, { state: 'closed' }), item(2)]))
  assert.deepEqual([withClosed.writes, withClosed.skipped], [1, { 'item-closed': 1 }])
})

test('אסימון אישור: תקף לאותה תוכנית; שינוי במלאי / בכללים / בפרמטרים / פג תוקף / מזויף / ללא סוד — נדחה', async () => {
  const args = bulkArgs(inventory(3))
  const plan = await planBulk(args)
  assert.equal((await confirmBulk({ ...args, token: plan.token })).ok, true)
  assert.equal((await confirmBulk({ ...bulkArgs(inventory(4)), token: plan.token })).code, 'plan-changed', 'נוסף פריט')
  assert.equal((await confirmBulk({ ...bulkArgs([item(1), item(2), item(3, { area: 'PDF' })]), token: plan.token })).code, 'plan-changed', 'פריט כבר לא תואם')
  assert.equal((await confirmBulk({ ...args, ctx: { ...args.ctx, rulesVersion: 'rv2' }, token: plan.token })).code, 'plan-changed', 'גרסת כללים אחרת')
  assert.equal((await confirmBulk({ ...args, batchSize: 3, token: plan.token })).code, 'plan-changed', 'גודל אצווה אחר')
  assert.equal((await confirmBulk({ ...args, paceMs: 3000, token: plan.token })).code, 'plan-changed', 'מרווח אחר')
  assert.equal((await confirmBulk({ ...args, now: NOW + BULK_DEFAULTS.ttlMs + 1, token: plan.token })).code, 'token-expired')
  assert.equal((await confirmBulk({ ...args, token: plan.token.replace(/.$/, (c) => (c === '0' ? '1' : '0')) })).code, 'plan-changed')
  assert.equal((await confirmBulk({ ...args, token: 'garbage' })).code, 'token-malformed')
  assert.equal((await confirmBulk({ ...args, secret: 'other-secret', token: plan.token })).code, 'plan-changed', 'סוד אחר')
  assert.equal((await confirmBulk({ ...args, secret: null, token: plan.token })).code, 'bulk-secret-missing')
  const noSecret = await planBulk({ ...args, secret: null })
  assert.deepEqual([noSecret.token, noSecret.confirmable, noSecret.tokenIssue], [null, false, 'bulk-secret-missing'])
})

test('מתג כיבוי: תוכנית כמות אינה ניתנת לאישור; אישור מסורב גם עם אסימון שהונפק לפני הכיבוי', async () => {
  const args = bulkArgs(inventory(2))
  const plan = await planBulk(args)
  const killed = { ...args, ctx: { ...args.ctx, flags: { ...LIVE, killSwitch: true } } }
  assert.equal((await planBulk(killed)).confirmable, false)
  assert.equal((await confirmBulk({ ...killed, token: plan.token })).code, 'kill-switch')
  assert.equal(verifyBulkToken({ plan, token: plan.token, secret: SECRET, now: NOW }).ok, true)
})

test('תכנון כמות → אישור → החלה: סוף-לסוף עם submit מדומה, פעם אחת בלבד', async () => {
  const args = bulkArgs(inventory(3))
  const plan = await planBulk(args)
  const confirmed = await confirmBulk({ ...args, token: plan.token })
  assert.equal(confirmed.ok, true)
  const ledger = createMemoryRuleLedger({ now: () => NOW })
  const sent = []
  const writes = confirmed.plan.batches.flatMap((b) => b.items.flatMap((i) => i.writes.map((w) => ({ ...w, itemKey: i.itemKey, nodeId: i.nodeId }))))
  const run = () => applyWrites({ writes, submit: async (b) => { sent.push(b); return ok() }, ledger, flags: LIVE, mode: 'existing', bulkConfirmed: true, batchSize: confirmed.plan.batchSize, paceMs: confirmed.plan.paceMs, sleep: async () => {} })
  assert.deepEqual((await run()).results.map((x) => x.outcome), ['applied', 'applied', 'applied'])
  assert.deepEqual((await run()).results.map((x) => x.code), ['already-claimed', 'already-claimed', 'already-claimed'])
  assert.equal(sent.length, 3)
})
