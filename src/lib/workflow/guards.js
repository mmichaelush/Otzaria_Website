/**
 * שערי הבטיחות של כתיבת Status / "ממתין" — מועבר מ-implementation/automation/sync-rules.mjs (ריפו הסקר,
 * Project sync) כדי שהאתר יפעל באותם כללים ולא בכלל מקביל. אותה חתימה והתנהגות; ההרחבה היחידה: factAt.
 * בדיקת השוויון מול המקור: guards.parity.test.mjs (מדלגת כשריפו הסקר אינו זמין).
 *
 * כל נקודה כאן תואמת עיקרון מהמפרט:
 *  D  כפילות: אותו אירוע (key+at) כמו ה-marker האחרון שהאוטומציה כתבה — מדלגים (שליחה חוזרת / ריצה חוזרת).
 *  O  סדר: אירוע ישן מה-marker לעולם לא דורס חדש.
 *  M  החלטה ידנית: שדה "ידני" כשערכו שונה ממה שהאוטומציה כתבה לאחרונה (marker), או — כשעדיין אין marker —
 *     כשאדם קבע אותו. שדה ידני נשמר מול מעברים "רכים". עובדה "קשה" (מיזוג, סגירה, גרסה, פתיחה מחדש) גוברת רק
 *     אם קרתה אחרי השינוי הידני.
 *
 * factAt (הרחבה): מועד העובדה הקשה (מיזוג/סגירה/גרסה). בחישוב מחדש תקופתי (בלי אירוע) ev.at הוא "עכשיו"
 * (לבדיקות D/O), ו-factAt הוא מועד העובדה — כדי שעובדה ישנה שהתגלתה מאוחר לא תיחשב "ישנה מהמארקר".
 */

export const BOT_LOGIN = /\[bot\]$|^(otzaria-bot|OtzariaBot|github-actions|dependabot|renovate)$/i

export const actorKind = (login) => (!login ? 'unknown' : BOT_LOGIN.test(login) ? 'automation' : 'human')

export const targetKey = (t) => (t === 'self' ? 'self' : t.pr ? `pr#${t.pr}` : `#${t.issue}`)

/**
 * @param {Array<{target:'self'|{issue:number}|{pr:number}, status?:string, waiting?:string|null, reason?:string, hard?:boolean, actorKind?:string}>} updates
 * @param {Record<string, {status?:string|null, waiting?:string|null, marker?:{at:string,key:string,status?:string|null,waiting?:string|null}|null, meta?:Record<string,{at?:string,kind?:string}>}>} currentByTarget
 * @param {{at?:string, key?:string, factAt?:string, force?:boolean}} ev
 * @returns {{ apply: object[], skipped: object[] }}
 */
export function guardUpdates(updates, currentByTarget, ev) {
  const apply = []
  const skipped = []
  for (const u of updates) {
    const k = targetKey(u.target)
    const c = currentByTarget[k] ?? {}
    const m = c.marker
    if (m && ev.at && m.at === ev.at && m.key === ev.key) { skipped.push({ target: u.target, why: 'duplicate-event' }); continue }
    if (m && ev.at && ev.at < m.at) { skipped.push({ target: u.target, why: 'stale-event' }); continue }
    const out = { ...u }
    for (const f of ['status', 'waiting']) {
      if (!(f in u)) continue
      const meta = c.meta?.[f]
      const now = c[f] ?? null
      const manual = m ? (now ?? null) !== (m[f] ?? null) : (now != null && meta?.kind === 'human')
      if (!manual) continue
      // force = בקשה מפורשת של מתחזק "חשב מחדש": מפעילה מחדש את ההערכה ומסירה את נעילת ההחלטה הידנית
      if (ev.force) continue
      const factAt = ev.factAt ?? ev.at
      const factIsNewer = u.hard && factAt && meta?.at && factAt > meta.at
      if (factIsNewer) continue
      delete out[f]
      skipped.push({ target: u.target, field: f, why: 'manual-decision', kept: now, wanted: u[f] })
    }
    if ('status' in out || 'waiting' in out) apply.push(Object.fromEntries(Object.entries(out).filter(([key]) => !['actorKind', 'hard'].includes(key))))
  }
  return { apply, skipped }
}
