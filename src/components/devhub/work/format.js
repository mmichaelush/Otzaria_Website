/**
 * עזרי תצוגה טהורים של לוח העבודה. נבדק ב-format.test.js.
 */
import { fmt } from './messages'

/** "לפני רגע" / "לפני 3 דקות" / "לפני שעה" ... — בגרנולריות של דקות (ui/RelativeTime עובד בימים ולכן לא מתאים לרענון) */
export function relativeAge(fromIso, nowMs) {
  const t = Date.parse(fromIso || '')
  if (!Number.isFinite(t) || !Number.isFinite(nowMs)) return ''
  const s = Math.max(0, Math.floor((nowMs - t) / 1000))
  if (s < 45) return 'לפני רגע'
  const m = Math.floor(s / 60)
  if (m < 2) return 'לפני דקה'
  if (m < 60) return `לפני ${fmt(m)} דקות`
  const h = Math.round(m / 60)
  if (h === 1) return 'לפני שעה'
  if (h === 2) return 'לפני שעתיים'
  if (h < 24) return `לפני ${fmt(h)} שעות`
  const d = Math.round(h / 24)
  if (d === 1) return 'לפני יום'
  if (d === 2) return 'לפני יומיים'
  return `לפני ${fmt(d)} ימים`
}

/** מספר שמות מאגר בסיבת partial: לפי שם עברי כשידוע; מאגר שלא ידוע (למשל מבקשה למאגר נסתר) לא מוצג בשמו */
export function reasonRepoText(reason, hebrewNames = {}) {
  const repos = reason?.repos
  if (!Array.isArray(repos) || !repos.length) return ''
  if (reason.code === 'repo_unavailable') return `${fmt(repos.length)} מאגרים`
  const names = repos.slice(0, 5).map((r) => hebrewNames[r] || r)
  return `${names.join(', ')}${repos.length > 5 ? ` ועוד ${fmt(repos.length - 5)}` : ''}`
}
