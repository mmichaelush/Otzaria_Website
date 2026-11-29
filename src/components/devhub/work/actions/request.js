/**
 * גוף הבקשה ל-POST /api/developers/actions לכל פעולה בחלונית הפרטים — טהור (נבדק ב-request.test.js).
 * ה-expected תמיד מגיע מהשרת (details.expected[actionId]): אותה פונקציה (definitions*.current) שה-handler משווה מולה,
 * כך ש"הערך שמוצג" והערך שנבדק זהים. כאן לא מחשבים ערך נוכחי בעצמנו.
 */

/** מפתח idempotency חדש (לכל לחיצה). תואם ^[A-Za-z0-9_-]{8,100}$ */
export function newIdempotencyKey() {
  const uuid = globalThis.crypto?.randomUUID?.()
  return uuid || `k-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`
}

const asNumber = (n) => (typeof n === 'number' ? n : Number(String(n ?? '').trim()))
const list = (x) => (Array.isArray(x) ? x : [])

/**
 * @param {string} id  מזהה הפעולה (ALL_ACTIONS)
 * @param {{ item: {repo:string, number:number, key:string}, expected?: Record<string, any>, fields?: Record<string, any>, dryRun?: boolean, idempotencyKey: string }} p
 * @returns {object} גוף JSON לשליחה
 */
export function buildActionRequest(id, { item, expected = {}, fields = {}, dryRun = false, idempotencyKey }) {
  const base = { action: id, repo: item.repo, number: item.number, expected: expected[id] ?? null, dryRun: Boolean(dryRun), idempotencyKey }
  switch (id) {
    case 'assign': return { ...base, assignee: String(fields.assignee || '').trim() }
    case 'release-task': return { ...base, ...(fields.assignee ? { assignee: String(fields.assignee).trim() } : {}) }
    case 'set-labels': case 'set-pr-labels': case 'set-pr-assignees': return { ...base, add: list(fields.add), remove: list(fields.remove) }
    case 'set-priority': case 'set-effort': case 'set-status': case 'set-area': case 'set-issue-type': case 'toggle-pr-draft':
      return { ...base, value: fields.value ?? null }
    case 'set-milestone': return { ...base, value: fields.value == null || fields.value === '' ? null : asNumber(fields.value) }
    case 'link-pr-to-issue': case 'unlink-pr-from-issue': return { ...base, prRepo: String(fields.prRepo || '').trim(), prNumber: asNumber(fields.prNumber) }
    case 'link-sub-issue':
      // הקישור נעשה על ההורה: הפריט הזה הוא התת-issue. ה-expected הוא ההורה הנוכחי של הפריט הזה.
      return { ...base, repo: String(fields.parentRepo || '').trim(), number: asNumber(fields.parentNumber), childRepo: item.repo, childNumber: item.number }
    case 'unlink-sub-issue': return { ...base, childRepo: String(fields.childRepo || '').trim(), childNumber: asNumber(fields.childNumber) }
    case 'request-reviewer': return { ...base, reviewers: list(fields.reviewers).map((r) => String(r).trim()).filter(Boolean) }
    case 'handover-claim': return { ...base, to: String(fields.to || '').trim() }
    case 'transfer-issue': return { ...base, targetRepo: String(fields.targetRepo || '').trim() }
    case 'clone-issue': return { ...base, targetRepo: String(fields.targetRepo || '').trim(), ...(fields.title != null ? { title: fields.title } : {}), ...(fields.body != null ? { body: fields.body } : {}) }
    case 'split-issue': return { ...base, expected: null, targets: list(fields.targets).map((t) => ({ repo: String(t.repo || '').trim(), title: String(t.title || '').trim(), body: t.body ?? '' })) }
    case 'create-subtask': return { ...base, expected: null, targetRepo: String(fields.targetRepo || item.repo).trim(), title: String(fields.title || '').trim(), body: fields.body ?? '' }
    default: return base // assign-self, claim-task, approve-claim, add-to-project: בלי שדות נוספים
  }
}
