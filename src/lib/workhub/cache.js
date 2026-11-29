/**
 * מטמון לשכבת הטעינה של לוח העבודה — בזיכרון התהליך, stale-while-revalidate, מפוצל לפי מחלקת הרשאה.
 *
 * - מפתח (workKey) כולל את מחלקת ההרשאה של הצופה (קבוצת המאגרים שהוא רשאי לראות; repos.permissionClass):
 *   שורות מנורמלות מסוננות לפי הצופה (הפניות למאגרים נסתרים נשמטות), ולכן לעולם לא משותפות בין מחלקות.
 * - טרי עד freshMs; אחרי זה ועד staleMs מוחזר המידע השמור מיד ומתרענן ברקע (stale:true); אחרי staleMs — טעינה.
 * - טעינות מקבילות לאותו מפתח יוצאות פעם אחת. כישלון לא נשמר; כישלון רענון ברקע משאיר את הישן.
 * - invalidate(tag) מוחק לפי תגית (repo:<שם>), ו-bumpGeneration(repo) מגדיל "דור" למאגר: הדור נכנס להערת
 *   השאילתה (queries.repoPageQuery) ולכן עוקף גם את מטמון 60 השניות של github.js.
 * - throttle לרענון ידני: לא יותר מפעם אחת ב-refreshMinMs לכל מאגר (אחרת הרענון משרת את המטמון).
 */
export const FRESH_MS = 60_000
export const STALE_MS = 5 * 60_000
export const REFRESH_MIN_MS = 15_000
const MAX_ENTRIES = 300

const lower = (s) => String(s || '').toLowerCase()

/** מפתח מטמון לעמוד: מחלקה | סוג | מצב | מאגר | סמן */
export const workKey = ({ permClass, kind, state, repo, cursor }) => `${permClass}|${kind}|${state}|${lower(repo)}|${cursor || '-'}`

export function createWorkCache({ now = Date.now, freshMs = FRESH_MS, staleMs = STALE_MS, refreshMinMs = REFRESH_MIN_MS, max = MAX_ENTRIES } = {}) {
  /** @type {Map<string, { value: any, at: number, tags: string[] }>} */
  const entries = new Map()
  const inflight = new Map()
  const background = new Set()
  const generations = new Map()
  const lastRefresh = new Map()
  let epoch = 0
  // מונה ביטולים: טעינה שהתחילה לפני ביטול לא תישמר (היא עלולה להחזיר מידע מלפני הכתיבה)
  let invalidations = 0

  function store(key, value, tags) {
    entries.delete(key)
    entries.set(key, { value, at: now(), tags })
    while (entries.size > max) entries.delete(entries.keys().next().value)
  }

  function load(key, loader, tags) {
    let p = inflight.get(key)
    if (!p) {
      const startedAt = invalidations
      p = (async () => { const v = await loader(); if (startedAt === invalidations) store(key, v, tags); return { value: v, at: now() } })()
      inflight.set(key, p)
      const clear = () => { if (inflight.get(key) === p) inflight.delete(key) }
      p.then(clear, clear)
    }
    return p
  }

  return {
    /**
     * @param {string} key
     * @param {() => Promise<any>} loader
     * @param {{ refresh?: boolean, tags?: string[] }} [opts]
     * @returns {Promise<{ value: any, fetchedAt: number, stale: boolean }>}
     */
    async read(key, loader, { refresh = false, tags = [] } = {}) {
      const hit = entries.get(key)
      if (hit && !refresh) {
        const age = now() - hit.at
        if (age <= freshMs) return { value: hit.value, fetchedAt: hit.at, stale: false }
        if (age <= staleMs) {
          if (!inflight.has(key)) {
            const bg = load(key, loader, tags).catch(() => {}).finally(() => background.delete(bg))
            background.add(bg)
          }
          return { value: hit.value, fetchedAt: hit.at, stale: true }
        }
      }
      const r = await load(key, loader, tags)
      return { value: r.value, fetchedAt: r.at, stale: false }
    },

    /** מחכה לכל הרענונים ברקע (לבדיקות) */
    async idle() { while (background.size) await Promise.all([...background]) },

    peek: (key) => entries.get(key)?.value,
    get size() { return entries.size },

    /** מוחק את כל הערכים עם התגית (למשל repo:otzaria), בכל מחלקות ההרשאה */
    invalidate(tag) {
      invalidations += 1
      for (const [k, e] of [...entries]) if (e.tags.includes(tag)) entries.delete(k)
    },

    /** הדור של מאגר (0 כברירת מחדל) — נכנס להערת השאילתה */
    generation: (repo) => epoch + (generations.get(lower(repo)) || 0),

    /** מגדיל דור למאגר, או לכולם (בלי repo) */
    bumpGeneration(repo) {
      if (repo) generations.set(lower(repo), (generations.get(lower(repo)) || 0) + 1)
      else epoch += 1
    },

    /**
     * רענון ידני למאגר: מתיר לכל היותר פעם ב-refreshMinMs. מחזיר true אם אושר (ואז הדור הוגדל והערכים נמחקו).
     */
    tryRefresh(repo) {
      const k = lower(repo)
      const t = now()
      if (t - (lastRefresh.get(k) || -Infinity) < refreshMinMs) return false
      lastRefresh.set(k, t)
      this.bumpGeneration(repo)
      this.invalidate(`repo:${k}`)
      return true
    },

    /** מוחק הכול (הדורות נשארים — הטעינה הבאה לא תיתקע על מטמון של github.js) */
    invalidateAll() { invalidations += 1; entries.clear() },

    clear() { entries.clear(); inflight.clear(); generations.clear(); lastRefresh.clear(); epoch = 0; invalidations += 1 },
  }
}

// מופע משותף לתהליך (כמו הלקוח של github.js)
const shared = createWorkCache()
export const getWorkCache = () => shared

/**
 * ווי ביטול אחרי כתיבה (devhubActions קורא לו אחרי שינוי מוצלח ב-GitHub): מוחק את הערכים של המאגר בכל
 * מחלקות ההרשאה ומגדיל את הדור, כך שהטעינה הבאה לא תקבל תשובה שמורה (גם לא של github.js).
 * בלי repo — מבטל את הכול.
 */
export function invalidateWorkCache(repo = null) {
  if (repo) { shared.bumpGeneration(repo); shared.invalidate(`repo:${lower(repo)}`) } else { shared.bumpGeneration(); shared.invalidateAll() }
}
