/**
 * "אני לוקח את זה" (claim) — למי שאין לו הרשאת שיוך (assign) ב-GitHub.
 *
 * ההחלטה (מנומקת): ל-GitHub אין "claim" מקורי. שיוך (assignee) דורש Triage, ותורם בלי הרשאה לא יכול לשייך את
 * עצמו; /claim ב-workflow אינו אטומי ואינו נבדק מול הרשאות האתר. לכן ה-claim הוא רשומה בטבלת בקרה קטנה באתר
 * (devhub_work_claims), באותה שיטה של טבלת ה-idempotency של #330 — לא מסד משימות מקביל:
 *   - GitHub נשאר מקור האמת לשיוך (assignee), לסטטוס, לתוויות ולכל שאר המצב. הרשומה כאן היא רק "נעילה": מי תפס, מתי.
 *   - "claim מאושר": רק משתמש שעבר את שערי #330 (תפקיד מפתח/מנהל, חשבון GitHub מקושר, גישת קריאה למאגר) תופס,
 *     ורק issue פתוח, בלי assignee אחר ובלי claim של מישהו אחר. מתחזק (Triage) יכול לאשר ל-assignee אמיתי
 *     (approve-claim), להעביר לאחר (handover-claim) או לשחרר (release-task).
 *   - אטומיות: מסמך אחד לכל פריט עבודה (_id = ה-node id היציב של ה-issue; שורד העברה בין מאגרים). תפיסה =
 *     insertOne (אינדקס ה-_id הייחודי) או עדכון מותנה {by:null}. שני אנשים בו-זמנית: בדיוק אחד זוכה, השני מקבל
 *     lost עם שם התופס. שחרור/העברה = עדכון מותנה ב-by הצפוי, כך ששינוי בו-זמני לא נדרס.
 *   - מכסה: לכל משתמש עד MAX_ACTIVE_CLAIMS תפיסות פעילות (מניעת "אגירה"). המכסה נבדקת לפני התפיסה ואינה
 *     אטומית בין פריטים שונים (race של שתי תפיסות בו-זמניות של אותו משתמש עלול לחרוג בתפיסה אחת — מכוון, זול ובטוח).
 *
 * הרשומה נחשפת ל-WorkItem כ-{ claim: { by, at, source } } (claimView).
 */
const COLLECTION = 'devhub_work_claims'
export const MAX_ACTIVE_CLAIMS = 3
const HISTORY_LIMIT = 20

const lower = (s) => String(s).toLowerCase()

/** רשומת ה-claim כפי שנחשפת לפעולות: {by, at, source:'claim'} או null כשאין תפיסה פעילה */
export function activeClaim(doc) {
  if (!doc?.by) return null
  return { by: doc.by, at: doc.at instanceof Date ? doc.at.toISOString() : String(doc.at), source: 'claim', via: doc.via ?? 'claim' }
}

/**
 * מה שמוצג ב-WorkItem.claim (חוזה Phase 6): תפיסה פעילה גוברת; אחרת assignee אמיתי ב-GitHub (source:'assignee');
 * אחרת null. `at` של assignee: item.assignedAt אם ידוע, אחרת item.updatedAt (GitHub אינו מחזיר "מתי שויך" בשאילתה הרגילה).
 * @param {{assignees?: string[], assignedAt?: string|null, updatedAt?: string|null}} item
 * @param {{by:string, at:string}|null} claim  תוצאת activeClaim
 */
export function claimView(item, claim) {
  if (claim?.by) return { by: claim.by, at: claim.at, source: 'claim' }
  const first = item?.assignees?.[0]
  return first ? { by: first, at: item.assignedAt || item.updatedAt || null, source: 'assignee' } : null
}

export function createClaimStore({ getCollection, now = Date.now, maxActive = MAX_ACTIVE_CLAIMS }) {
  let ready
  async function collection() {
    const c = await getCollection()
    // אינדקס לספירת תפיסות פעילות של משתמש
    ready ??= c.createIndex({ byLower: 1 }).catch((error) => { ready = null; throw error })
    await ready
    return c
  }
  const historyEntry = (type, by, extra = {}) => ({ type, by, at: new Date(now()), ...extra })

  return {
    async get(workId) {
      const c = await collection()
      return activeClaim(await c.findOne({ _id: workId }))
    },

    /** התפיסות הפעילות של משתמש (לתצוגת "המשימות שלי"): [{ workId, by, at, repo, number }], קריאה בלבד */
    async listByUser(by) {
      const c = await collection()
      const docs = await c.find({ byLower: lower(by) }).limit(maxActive * 10).toArray()
      return docs.map((d) => ({ workId: d._id, repo: d.repo ?? null, number: d.number ?? null, ...activeClaim(d) }))
    },

    /** התפיסות הפעילות של כמה פריטים (workId = node id): Map<workId, {by, at, source}>; קריאה בלבד */
    async getMany(workIds) {
      const ids = [...new Set((workIds || []).filter((id) => typeof id === 'string' && id))]
      const out = new Map()
      if (!ids.length) return out
      const c = await collection()
      for (let i = 0; i < ids.length; i += 500) {
        for (const d of await c.find({ _id: { $in: ids.slice(i, i + 500) }, by: { $ne: null } }).toArray()) out.set(d._id, activeClaim(d))
      }
      return out
    },

    /**
     * תפיסה אטומית. @returns {{ok:true, claim}|{ok:false, reason:'held'|'quota', holder?:string}}
     */
    async acquire({ workId, by, repo, number, via = 'claim' }) {
      const c = await collection()
      if ((await c.countDocuments({ byLower: lower(by) })) >= maxActive) return { ok: false, reason: 'quota', limit: maxActive }
      const at = new Date(now())
      const fresh = { _id: workId, by, byLower: lower(by), at, via, repo, number, history: [historyEntry('claim', by)] }
      try {
        await c.insertOne(fresh)
        return { ok: true, claim: activeClaim(fresh) }
      } catch (error) {
        if (error?.code !== 11000) throw error
      }
      // המסמך קיים: מותר רק אם שוחרר (by:null). העדכון המותנה הוא שמכריע בין שני תופסים בו-זמניים.
      const res = await c.updateOne(
        { _id: workId, by: null },
        { $set: { by, byLower: lower(by), at, via, repo, number }, $push: { history: { $each: [historyEntry('claim', by)], $slice: -HISTORY_LIMIT } } },
      )
      if (res.modifiedCount === 1) return { ok: true, claim: activeClaim({ by, at, via }) }
      const holder = await c.findOne({ _id: workId })
      return { ok: false, reason: 'held', holder: holder?.by ?? null }
    },

    /** שחרור מותנה ב-by הצפוי (expectedBy). @returns {{ok:boolean, holder?:string|null}} */
    async release({ workId, expectedBy, actor, reason = 'release' }) {
      const c = await collection()
      const res = await c.updateOne(
        { _id: workId, byLower: lower(expectedBy) },
        { $set: { by: null, byLower: null, releasedAt: new Date(now()) }, $push: { history: { $each: [historyEntry(reason, expectedBy, { actor })], $slice: -HISTORY_LIMIT } } },
      )
      if (res.modifiedCount === 1) return { ok: true }
      const holder = await c.findOne({ _id: workId })
      return { ok: false, holder: holder?.by ?? null }
    },

    /** העברה מותנית: מ-expectedBy ל-to (שהמבצע בדק שיש לו גישה). אותה מכסה חלה על היעד. */
    async handover({ workId, expectedBy, to, actor }) {
      const c = await collection()
      if (lower(expectedBy) !== lower(to) && (await c.countDocuments({ byLower: lower(to) })) >= maxActive) return { ok: false, reason: 'quota', limit: maxActive, holder: expectedBy }
      const res = await c.updateOne(
        { _id: workId, byLower: lower(expectedBy) },
        { $set: { by: to, byLower: lower(to), at: new Date(now()), via: 'handover' }, $push: { history: { $each: [historyEntry('handover', expectedBy, { to, actor })], $slice: -HISTORY_LIMIT } } },
      )
      if (res.modifiedCount === 1) return { ok: true }
      const holder = await c.findOne({ _id: workId })
      return { ok: false, reason: 'held', holder: holder?.by ?? null }
    },
  }
}

export { COLLECTION as CLAIMS_COLLECTION }
