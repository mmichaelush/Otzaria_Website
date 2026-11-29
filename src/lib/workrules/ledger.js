/**
 * ledger פעולות הכללים — החוזה לשמירת אידמפוטנטיות שעוברת בין תהליכי שרת (pm2 עם כמה תהליכים, הפעלות מחדש).
 *
 * חוזה (כל מימוש חייב לקיים):
 *   claim({ key, ruleId, nodeId, actionType, value, depth, mode })
 *        → { claimed: true }  |  { claimed: false, previous: { state, ... } }
 *        אטומי: מבין כמה תהליכים שקוראים claim לאותו key — בדיוק אחד מקבל claimed:true.
 *   finish(key, { state: 'applied', result? })    הפעולה בוצעה: הרישום נשמר (retention ארוך, אפילו שנה) — אותה פעולה
 *        על אותו פריט לא תבוצע שוב ("new-only" = פעם אחת לכל פריט).
 *   markUncertain(key, info)                       לא ידוע אם בוצע (שגיאת רשת באמצע): הרישום נשאר ולא פג — עד אימות
 *        ידני ב-GitHub (כמו idempotency.js של חבילת הפעולות). לעולם לא "מתירים" ניסיון נוסף אוטומטית.
 *   release(key)                                   כשל ודאי שלא כתב כלום (אימות נכשל, 409 לפני כתיבה): מוחק את ה-claim.
 *   get(key) → רשומה | null
 *   recentApplied({ nodeId, sinceMs }) → רשומות שבוצעו לאחרונה על הפריט (לזיהוי אירוע שנגרם בידי כלל)
 *
 * ה-claim נרשם לפני כל כתיבה, ו-claim תקוע (תהליך שנפל) לעולם לא פג — כמו ב-idempotency.js.
 * נשמרים hash של המפתח ו-hash של הערך בלבד + מטא-דאטה לא רגישה: אין סודות, אין טוקנים, אין טקסט משתמש.
 * dry-run אינו כותב ל-ledger כלל (רק get).
 *
 * מימושים: createMemoryRuleLedger (בדיקות / תהליך יחיד), createMongoRuleLedger (ייצור, אוסף devhub_workrule_actions).
 */
import { createHash } from 'node:crypto'
import { valueHash } from './keys.js'

const hash = (s) => createHash('sha256').update(s).digest('hex')
const DAY = 24 * 60 * 60_000
export const DEFAULT_RETENTION_MS = 400 * DAY

const meta = ({ ruleId, nodeId, actionType, value, depth = 1, mode = 'new' }) => ({ ruleId, nodeId, actionType, valueHash: valueHash(value), depth, mode })

export function createMemoryRuleLedger({ now = Date.now, retentionMs = DEFAULT_RETENTION_MS } = {}) {
  const map = new Map()
  const live = (e) => e && !(e.state === 'applied' && e.expiresAt <= now())
  return {
    async claim(entry) {
      const id = hash(entry.key)
      const previous = map.get(id)
      if (live(previous)) return { claimed: false, previous: { ...previous } }
      map.set(id, { _id: id, ...meta(entry), state: 'claimed', createdAt: now() })
      return { claimed: true }
    },
    async finish(key, { state = 'applied' } = {}) {
      const e = map.get(hash(key))
      if (!e) throw new Error('Lost rule claim; verify GitHub before retrying')
      Object.assign(e, { state, appliedAt: now(), expiresAt: now() + retentionMs })
    },
    async markUncertain(key) {
      const e = map.get(hash(key))
      if (e) e.state = 'uncertain'
    },
    async release(key) { const e = map.get(hash(key)); if (e?.state === 'claimed') map.delete(hash(key)) },
    async get(key) { const e = map.get(hash(key)); return live(e) ? { ...e } : null },
    async recentApplied({ nodeId, sinceMs }) {
      return [...map.values()].filter((e) => e.nodeId === nodeId && ['applied', 'uncertain'].includes(e.state) && now() - (e.appliedAt ?? e.createdAt) <= sinceMs).map((e) => ({ ...e }))
    },
  }
}

export function createMongoRuleLedger({ getCollection, now = Date.now, retentionMs = DEFAULT_RETENTION_MS }) {
  let ready
  async function collection() {
    const c = await getCollection()
    ready ??= Promise.all([
      c.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
      c.createIndex({ nodeId: 1, createdAt: -1 }),
    ]).catch((error) => { ready = null; throw error })
    await ready
    return c
  }
  return {
    async claim(entry) {
      const c = await collection()
      const _id = hash(entry.key)
      // רק רשומות שבוצעו ופג תוקפן נמחקות; claim תקוע או לא-ודאי לעולם לא נמחק.
      await c.deleteOne({ _id, state: 'applied', expiresAt: { $lte: new Date(now()) } })
      try {
        await c.insertOne({ _id, ...meta(entry), state: 'claimed', createdAt: new Date(now()) })
        return { claimed: true }
      } catch (error) {
        if (error?.code !== 11000) throw error
        const previous = await c.findOne({ _id })
        return { claimed: false, previous: previous ? { state: previous.state, ruleId: previous.ruleId, actionType: previous.actionType, createdAt: previous.createdAt, appliedAt: previous.appliedAt ?? null } : { state: 'unknown' } }
      }
    },
    async finish(key, { state = 'applied' } = {}) {
      const c = await collection()
      const update = await c.updateOne({ _id: hash(key), state: 'claimed' }, { $set: { state, appliedAt: new Date(now()), expiresAt: new Date(now() + retentionMs) } })
      if (update.matchedCount !== 1) throw new Error('Lost rule claim; verify GitHub before retrying')
    },
    async markUncertain(key) {
      const c = await collection()
      await c.updateOne({ _id: hash(key), state: 'claimed' }, { $set: { state: 'uncertain', appliedAt: new Date(now()) } })
    },
    async release(key) {
      const c = await collection()
      await c.deleteOne({ _id: hash(key), state: 'claimed' })
    },
    async get(key) {
      const c = await collection()
      const e = await c.findOne({ _id: hash(key) })
      if (!e || (e.state === 'applied' && e.expiresAt <= new Date(now()))) return null
      return { state: e.state, ruleId: e.ruleId, nodeId: e.nodeId, actionType: e.actionType, valueHash: e.valueHash, depth: e.depth, mode: e.mode }
    },
    async recentApplied({ nodeId, sinceMs }) {
      const c = await collection()
      const since = new Date(now() - sinceMs)
      const rows = await c.find({ nodeId, state: { $in: ['applied', 'uncertain'] }, $or: [{ appliedAt: { $gte: since } }, { appliedAt: { $exists: false }, createdAt: { $gte: since } }] }).toArray()
      return rows.map((e) => ({ state: e.state, ruleId: e.ruleId, nodeId: e.nodeId, actionType: e.actionType, valueHash: e.valueHash, depth: e.depth }))
    },
  }
}
