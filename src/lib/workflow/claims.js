/**
 * שני מפתחים שלוקחים את אותה משימה בו-זמנית — הכרעה טהורה (מועבר מ-implementation/automation/claim.mjs resolveRace,
 * ומחמיר בשוויון זמנים: לפי שם משתמש, כדי שההכרעה תהיה דטרמיניסטית בכל תהליך שרת).
 *
 * הזוכה: הבקשה התקפה המוקדמת ביותר (תקפה = מי שבאמת רשום כמשויך ב-GitHub). האחרים — מפסידים, עם הודעה בעברית.
 * ב-GitHub השיוך עצמו הוא מקור האמת, ופעולת assign בחבילת הפעולות כוללת expected (409 כששונה בידי מישהו אחר),
 * כך שגם בלי שכבה זו אי אפשר "לדרוס" משויך קיים.
 */
export function resolveClaimRace(claims, assignees = []) {
  const set = new Set((assignees || []).map((a) => a.toLowerCase()))
  const valid = (claims || [])
    .filter((c) => c?.login && set.has(c.login.toLowerCase()))
    .sort((a, b) => String(a.at ?? a.createdAt ?? '').localeCompare(String(b.at ?? b.createdAt ?? '')) || a.login.toLowerCase().localeCompare(b.login.toLowerCase()))
  if (valid.length <= 1) return { keep: valid[0]?.login ?? null, undo: [], messages: [] }
  const keep = valid[0].login
  return {
    keep,
    undo: valid.slice(1).map((c) => c.login),
    messages: valid.slice(1).map((c) => `@${c.login}: המשימה כבר נלקחה בידי @${keep} (הבקשה שלו הגיעה קודם). אפשר לבחור משימה אחרת.`),
  }
}
