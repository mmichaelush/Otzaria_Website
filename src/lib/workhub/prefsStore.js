/**
 * גישה להעדפות לוח העבודה ב-MongoDB (models/WorkHubPrefs.js). המפתח הוא מזהה המשתמש מה-session בלבד —
 * הוא לעולם לא נלקח מגוף בקשה, ולכן אי אפשר לקרוא או לדרוס העדפות של משתמש אחר.
 * הקלט כבר עבר sanitizePrefs (prefs.js).
 */
import { emptyPrefs } from './prefs.js'

export const USER_ID_RE = /^[A-Za-z0-9_-]{1,64}$/

const toPrefs = (doc) => (doc
  ? {
    favorites: [...(doc.favorites || [])],
    repoGroups: (doc.repoGroups || []).map((g) => ({ id: g.id, name: g.name, repos: [...(g.repos || [])] })),
    savedViews: (doc.savedViews || []).map((v) => ({ id: v.id, name: v.name, kind: v.kind, query: v.query })),
    lastFilter: doc.lastFilter?.kind ? { kind: doc.lastFilter.kind, query: doc.lastFilter.query || '' } : null,
  }
  : emptyPrefs())

/** @param {import('mongoose').Model<any>} Model */
export function createPrefsStore(Model) {
  const assertUser = (userId) => {
    if (typeof userId !== 'string' || !USER_ID_RE.test(userId)) throw new Error('invalid user id')
  }
  return {
    /** @returns {Promise<{ prefs: ReturnType<typeof emptyPrefs>, rev: number }>} משתמש בלי מסמך — העדפות ריקות, rev 0 */
    async get(userId) {
      assertUser(userId)
      const doc = await Model.findOne({ userId }).lean()
      return { prefs: toPrefs(doc), rev: doc?.rev ?? 0 }
    },

    /**
     * החלפה מלאה של ההעדפות. baseRev (מספר) — כתיבה מותנית: אם בינתיים נכתבה גרסה חדשה (לשונית אחרת) → conflict.
     * @returns {Promise<{ ok: true, rev: number } | { ok: false, conflict: true, current: { prefs: object, rev: number } }>}
     */
    async put(userId, prefs, { baseRev } = {}) {
      assertUser(userId)
      const conditional = Number.isInteger(baseRev) && baseRev >= 0
      const filter = conditional ? { userId, rev: baseRev } : { userId }
      const update = {
        $set: { favorites: prefs.favorites, repoGroups: prefs.repoGroups, savedViews: prefs.savedViews, lastFilter: prefs.lastFilter },
        $inc: { rev: 1 },
      }
      let doc = null
      // שתי כתיבות ראשונות מקבילות לאותו משתמש: ה-upsert של השנייה נופל על מפתח כפול — מנסים שוב פעם אחת
      for (let attempt = 0; attempt < 2 && !doc; attempt += 1) {
        try {
          // upsert מותר כשאין התניה, או כשהלקוח מצפה למסמך חדש (baseRev 0); אחרת מסמך חסר = התנגשות
          doc = await Model.findOneAndUpdate(filter, update, { upsert: !conditional || baseRev === 0, returnDocument: 'after', setDefaultsOnInsert: true }).lean()
        } catch (error) {
          if (error?.code !== 11000) throw error
          if (conditional) break
        }
      }
      if (doc) return { ok: true, rev: doc.rev }
      return { ok: false, conflict: true, current: await this.get(userId) }
    },
  }
}
