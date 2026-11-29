/**
 * משימות פנויות (spec §12) — סיווג טהור של issue פתוח בלי אחראי לקבוצה אחת. הסיווג נשען על כל מה שיש בפריט (מצב ושדה
 * "ממתין" בלוח העבודה, חסימות, מאמץ, תתי-משימות, תוויות, רשימת המשימות למתחילים) — לא רק על good first issue / help wanted.
 *
 * מה אינו פנוי (free:false, עם סיבה): סגור; PR; מאגר ארכיון / פורק; יש assignee; יש תפיסה (claim) פעילה מכל סוג;
 * יש PR שסוגר אותו (פתוח או ממוזג); המצב בלוח הוא "בעבודה" / "בסקירה" / "מוזג – טרם שוחרר" / "הושלם".
 *
 * קבוצה ראשית אחת בלבד לכל פריט — לפי סדר העדיפות (הראשון שמתאים; השאר ב-also):
 *   1. decision       — שדה "ממתין" = החלטה / מתחזק, או ממתין לסיווג (Status / תווית): מתחזק צריך להכריע קודם
 *   2. clarification  — ממתין למידע (Status / תווית), או "ממתין" = מדווח
 *   3. blocked        — יש חוסם פתוח (blockedBy), או "ממתין" = תלות
 *   4. complex        — מאמץ גבוה, תתי-משימות, או תווית מורכבות (complex / hard / epic / מורכב)
 *   5. starter        — good first issue / newcomer, או ברשימת המשימות למתחילים (ctx.starterKeys)
 *   6. ready          — Status "מוכן לטיפול" או תווית help wanted / ready
 *   7. unsorted       — אין שום סימן: אי אפשר לדעת אם מוכנה (תמיד האחרונה; לא נחשבת ב-also)
 * ההיגיון: משימה שאי אפשר להתחיל בה (החלטה / מידע / חסימה) לא תוצג כמוכנה גם אם יש עליה good first issue;
 * מורכבת גוברת על "מתחילים" כדי שלא נציע למתחיל משימה שסומנה גדולה.
 */
import { facetCounts, sortItems } from './filters.js'
import { FREE_GROUP_HINTS, FREE_GROUP_LABELS, NOT_FREE_LABELS } from './labels.js'
import { STATUS_READY } from '../devhub/projectFields.js'

const lc = (s) => String(s || '').toLowerCase()

/** סדר העדיפות לקביעת הקבוצה הראשית (ראו הכותרת) */
export const FREE_GROUP_PRECEDENCE = Object.freeze(['decision', 'clarification', 'blocked', 'complex', 'starter', 'ready', 'unsorted'])
/** סדר ההצגה בממשק: קודם מה שאפשר לקחת */
export const FREE_GROUP_ORDER = Object.freeze(['ready', 'starter', 'complex', 'clarification', 'blocked', 'decision', 'unsorted'])

export const FREE_GROUPS = Object.freeze(FREE_GROUP_ORDER.map((id) => Object.freeze({ id, label: FREE_GROUP_LABELS[id], hint: FREE_GROUP_HINTS[id] })))

const IN_PROGRESS_STATUSES = new Set(['בעבודה', 'בסקירה', 'מוזג – טרם שוחרר', 'הושלם'])
const STARTER_LABELS = new Set(['good first issue', 'good-first-issue', 'newcomer', 'starter'])
const READY_LABELS = new Set(['help wanted', 'ready', 'ready for development', 'מוכן לטיפול'])
const COMPLEX_LABELS = new Set(['complex', 'hard', 'difficult', 'epic', 'מורכב'])
const DECISION_LABELS = new Set(['needs-decision', 'needs decision', 'decision', 'ממתין להחלטה'])
const DECISION_WAITING_VALUES = new Set(['החלטה', 'מתחזק'])
const CLARIFY_WAITING_VALUES = new Set(['מדווח'])
const BLOCK_WAITING_VALUES = new Set(['תלות'])

const labelSet = (item) => new Set((item.labels || []).map(lc))
const hasAny = (set, wanted) => [...set].some((l) => wanted.has(l))
const reason = (code, he) => ({ code, he })

/** למה פריט אינו פנוי, או null כשהוא פנוי (לפני סיווג הקבוצה) */
export function notFreeReason(item) {
  if (item.kind && item.kind !== 'issue') return 'not_issue'
  if (item.state !== 'open') return 'closed'
  if (item.repoArchived || item.repoFork) return 'repo_inactive'
  if ((item.assignees || []).length) return 'assigned'
  if (item.claim?.by) return 'claimed'
  if ((item.linkedPrs || []).some((p) => p.closes && (p.state === 'open' || p.merged))) return 'linked_pr'
  if (item.status && IN_PROGRESS_STATUSES.has(item.status)) return 'in_progress'
  return null
}

/**
 * @param {object} item  WorkItem (issue)
 * @param {{ starterKeys?: Set<string>|string[] }} [ctx]  starterKeys — מפתחות "repo#number" (באותיות קטנות) של newcomer-tasks.json
 * @returns {{ free: false, reason: string, he: string }
 *   | { free: true, group: string, label: string, hint: string, reasons: {code:string, he:string}[], also: string[] }}
 */
export function classifyFreeTask(item, ctx = {}) {
  const why = notFreeReason(item)
  if (why) return { free: false, reason: why, he: NOT_FREE_LABELS[why] }
  const labels = labelSet(item)
  const starterKeys = ctx.starterKeys instanceof Set ? ctx.starterKeys : new Set([...(ctx.starterKeys || [])].map(lc))
  const matches = new Map()
  const add = (group, code, he) => {
    if (!matches.has(group)) matches.set(group, [])
    matches.get(group).push(reason(code, he))
  }

  if (DECISION_WAITING_VALUES.has(item.waitingField)) add('decision', 'project-waiting', `בלוח העבודה: ממתין ל${item.waitingField === 'החלטה' ? 'החלטה' : 'מתחזק'}`)
  if (hasAny(labels, DECISION_LABELS)) add('decision', 'label-decision', 'תווית: ממתין להחלטה')
  if (item.waitingOn === 'triage') add('decision', 'triage', 'ממתין לסיווג של מתחזק')

  if (item.waitingOn === 'info') add('clarification', 'info', 'ממתין למידע')
  if (CLARIFY_WAITING_VALUES.has(item.waitingField)) add('clarification', 'project-waiting', 'בלוח העבודה: ממתין למדווח')

  if (item.blocked) add('blocked', 'blocked-by', `חסום על ידי ${(item.blockedBy || []).join(', ') || 'משימה אחרת'}`)
  if (BLOCK_WAITING_VALUES.has(item.waitingField)) add('blocked', 'project-waiting', 'בלוח העבודה: ממתין לתלות')

  if (item.effort === 'High') add('complex', 'effort-high', 'מאמץ גבוה')
  if (item.subIssues?.total > 0) add('complex', 'sub-issues', `יש ${item.subIssues.total} תתי-משימות`)
  if (hasAny(labels, COMPLEX_LABELS)) add('complex', 'label-complex', 'תווית מורכבות')

  if (hasAny(labels, STARTER_LABELS)) add('starter', 'label-starter', 'תווית: מתאימה למתחילים')
  if (starterKeys.has(lc(item.key))) add('starter', 'newcomer-list', 'ברשימת המשימות למתחילים')

  if (item.status === STATUS_READY) add('ready', 'status-ready', 'בלוח העבודה: מוכן לטיפול')
  if (hasAny(labels, READY_LABELS)) add('ready', 'label-ready', 'תווית: מבקשים עזרה')

  const found = FREE_GROUP_PRECEDENCE.filter((g) => matches.has(g))
  if (!found.length) {
    return { free: true, group: 'unsorted', label: FREE_GROUP_LABELS.unsorted, hint: FREE_GROUP_HINTS.unsorted, reasons: [reason('no-signal', 'אין מצב בלוח ואין תווית מתאימה')], also: [] }
  }
  const [group, ...also] = found
  return { free: true, group, label: FREE_GROUP_LABELS[group], hint: FREE_GROUP_HINTS[group], reasons: matches.get(group), also }
}

/** @returns {object[]} עותקים של הפריטים הפנויים בלבד, עם free = תוצאת הסיווג */
export function annotateFree(items, ctx = {}) {
  const out = []
  for (const item of items) {
    const c = classifyFreeTask(item, ctx)
    if (c.free) out.push({ ...item, free: c })
  }
  return out
}

const FREE_SORT = [{ key: 'priority', dir: 'asc' }, { key: 'updated', dir: 'desc' }]

/**
 * הקבוצות לממשק. counts — לפי facetCounts, בסדר FREE_GROUPS וגם כשהמונה 0.
 * @param {object[]} items  WorkItem[] (גם לא פנויים — הם נספרים ב-excluded)
 * @returns {{ total: number, items: object[], groups: { id: string, label: string, hint: string, count: number, items: object[] }[],
 *   counts: { id: string, label: string, count: number }[], excluded: { count: number, byReason: { reason: string, he: string, count: number }[] } }}
 */
export function groupFreeTasks(items, ctx = {}) {
  const notFree = new Map()
  const free = []
  for (const item of items) {
    const c = classifyFreeTask(item, ctx)
    if (c.free) free.push({ ...item, free: c })
    else notFree.set(c.reason, (notFree.get(c.reason) || 0) + 1)
  }
  const byGroup = new Map(FREE_GROUPS.map((g) => [g.id, []]))
  for (const item of sortItems(free, FREE_SORT)) byGroup.get(item.free.group).push(item)
  const facet = new Map(facetCounts(free, (i) => i.free.group).map((c) => [c.value, c.count]))
  const groups = FREE_GROUPS.map((g) => ({ ...g, count: facet.get(g.id) || 0, items: byGroup.get(g.id) }))
  return {
    total: free.length,
    items: groups.flatMap((g) => g.items),
    groups,
    counts: groups.map(({ id, label, count }) => ({ id, label, count })),
    excluded: {
      count: items.length - free.length,
      byReason: [...notFree].map(([r, count]) => ({ reason: r, he: NOT_FREE_LABELS[r], count })).sort((a, b) => b.count - a.count),
    },
  }
}

/** מפתחות "repo#number" באותיות קטנות מתוך newcomer-tasks.json (data.tasks) */
export function starterKeysFrom(newcomerData) {
  return new Set((newcomerData?.tasks || []).map((t) => lc(`${t.repo}#${t.number}`)))
}
