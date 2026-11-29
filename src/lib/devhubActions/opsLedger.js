/**
 * יומן "משבצות" לפעולות רב-שלביות (שכפול / פיצול): משבצת אחת לכל issue חדש שהפעולה יוצרת. מטרתו — התאוששות
 * בלי כפילויות כשפעולה נכשלה באמצע (חלק מה-issues נוצרו וחלק לא), או כשהבקשה נשלחה שוב עם מפתח idempotency חדש.
 *
 * המפתח של משבצת (slotId) דטרמיניסטי: hash של {פעולה, issue המקור (node id), מאגר יעד, כותרת}. לכן "אותה תת-משימה"
 * נקראת אותו דבר גם בניסיון שני. מצבים:
 *   started — נרשם לפני הכתיבה ל-GitHub. אם התהליך קרס אחרי היצירה ולפני שנשמרה התוצאה, המשבצת נשארת started:
 *             הניסיון הבא מחפש ב-GitHub את הסימון (<!-- devhub-op:ID -->) ורק אם לא נמצא — לא יוצר כלום ודורש בדיקה ידנית.
 *             (חיפוש GitHub עלול לאחר באינדוקס; לכן אין יצירה "על עיוור" — עדיף לעצור מלשכפל.)
 *   created — ה-issue נוצר; result = {id, number, url, repo}. linked = 'sub-issue' | 'tasklist' | null.
 * כתיבה אטומית: insertOne עם _id ייחודי; שני תהליכים שמנסים אותה משבצת בו-זמנית — רק אחד מקבל 'new'.
 * נשמרים מזהים בלבד (לא כותרות/גופים).
 */
import { createHash } from 'node:crypto'

export const OPS_COLLECTION = 'devhub_action_ops'

export const slotIdFor = ({ action, sourceNodeId, targetRepo, title }) => createHash('sha256')
  .update(JSON.stringify([action, sourceNodeId, String(targetRepo).toLowerCase(), String(title).trim().toLowerCase()])).digest('hex').slice(0, 32)

export function createOpsLedger({ getCollection, now = Date.now }) {
  return {
    /** @returns {Promise<{state:'new'}|{state:'done', record:object}|{state:'unknown', record:object}>} */
    async begin(slotId, meta = {}) {
      const c = await getCollection()
      try {
        await c.insertOne({ _id: slotId, status: 'started', ...meta, createdAt: new Date(now()) })
        return { state: 'new' }
      } catch (error) {
        if (error?.code !== 11000) throw error
      }
      const record = await c.findOne({ _id: slotId })
      if (!record) return { state: 'new' } // נמחקה בין הניסיונות (abandon) — הבא בתור
      return record.status === 'created' ? { state: 'done', record } : { state: 'unknown', record }
    },
    async complete(slotId, result) {
      const c = await getCollection()
      await c.updateOne({ _id: slotId }, { $set: { status: 'created', result, completedAt: new Date(now()) } })
    },
    async setLinked(slotId, how) {
      const c = await getCollection()
      await c.updateOne({ _id: slotId }, { $set: { linked: how, linkedAt: new Date(now()) } })
    },
    /** דחייה סופית של GitHub (4xx): לא נוצר דבר — משחררים את המשבצת לניסיון נקי */
    async abandon(slotId) {
      const c = await getCollection()
      await c.deleteOne({ _id: slotId, status: 'started' })
    },
    async get(slotId) {
      const c = await getCollection()
      return c.findOne({ _id: slotId })
    },
  }
}

/** אותה ממשקיות בזיכרון — לבדיקות יחידה (ובדיקת חוזה מול Mongo) */
export function createMemoryOpsLedger() {
  const map = new Map()
  return {
    map,
    async begin(slotId, meta = {}) {
      const hit = map.get(slotId)
      if (!hit) { map.set(slotId, { _id: slotId, status: 'started', ...meta, createdAt: new Date() }); return { state: 'new' } }
      return hit.status === 'created' ? { state: 'done', record: hit } : { state: 'unknown', record: hit }
    },
    async complete(slotId, result) { Object.assign(map.get(slotId), { status: 'created', result }) },
    async setLinked(slotId, how) { Object.assign(map.get(slotId), { linked: how }) },
    async abandon(slotId) { if (map.get(slotId)?.status === 'started') map.delete(slotId) },
    async get(slotId) { return map.get(slotId) ?? null },
  }
}
