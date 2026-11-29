/**
 * עזרי בדיקות לחלונית הפרטים והפעולות: תשובת פרטים מלאה מהשרת (בצורת detailsService), ו-fetch מדומה עם ניתוב לפי כתובת.
 * לא נטען בקוד ייצור. שום כתיבה אמיתית: כל ה-POST הולכים ל-handler שהבדיקה מגדירה.
 */
import { makeItem } from '@/lib/workhub/testing'

const ALL = {
  assign: 'שיוך למפתח', 'assign-self': 'שיוך עצמי', 'release-task': 'שחרור משימה', 'claim-task': 'אני לוקח את זה', 'approve-claim': 'אישור תפיסה כשיוך ב-GitHub',
  'handover-claim': 'העברת תפיסה למפתח אחר', 'set-labels': 'שינוי תוויות', 'set-priority': 'שינוי עדיפות', 'set-effort': 'שינוי מאמץ (Effort)', 'set-status': 'שינוי Status בלוח העבודה',
  'set-area': 'שינוי תחום', 'set-issue-type': 'שינוי סוג issue', 'set-milestone': 'שינוי milestone (גרסת יעד)', 'add-to-project': 'הוספה ללוח העבודה',
  'link-pr-to-issue': 'קישור PR ל-issue (סוגר)', 'unlink-pr-from-issue': 'ניתוק PR מ-issue', 'link-sub-issue': 'קישור issue כתת-issue (Sub-issue)', 'unlink-sub-issue': 'ניתוק תת-issue',
  'transfer-issue': 'העברת issue למאגר אחר (transferIssue)', 'clone-issue': 'שכפול issue למאגר אחר', 'split-issue': 'פיצול לתתי-משימות במאגרים', 'create-subtask': 'פתיחת תת-משימה',
  'request-reviewer': 'בקשת סקירה ל-PR', 'set-pr-labels': 'שינוי תוויות ב-PR', 'set-pr-assignees': 'שינוי משויכים ב-PR', 'toggle-pr-draft': 'טיוטה / מוכן לסקירה',
}
export const ISSUE_ACTIONS = ['assign', 'assign-self', 'release-task', 'claim-task', 'set-labels', 'set-priority', 'set-effort', 'set-status', 'set-area', 'set-issue-type', 'set-milestone', 'add-to-project', 'link-pr-to-issue', 'link-sub-issue', 'transfer-issue', 'clone-issue', 'split-issue', 'create-subtask']
export const PR_ACTIONS = ['set-pr-labels', 'set-pr-assignees', 'request-reviewer', 'toggle-pr-draft']

export const actionList = (ids) => ids.map((id) => ({ id, label: ALL[id], group: 'x' }))

/**
 * תשובת GET /api/developers/work/issue. o.available — מזהי הפעולות הזמינות; o.unavailable — [{id, reason}].
 * ברירת מחדל: מתחזק עם כל הפעולות על issue פתוח, השרת במצב כתיבה אמיתית (dryRun:false).
 */
export function makeDetails(o = {}) {
  const item = makeItem({ repo: 'otzaria', repoHe: 'אוצריא', number: 7, title: 'באג בחיפוש', labels: ['bug'], assignees: ['dana'], issueType: 'Bug', priority: 'P1', status: 'בעבודה', area: 'חיפוש', ...(o.item || {}) })
  const available = o.available ?? ISSUE_ACTIONS
  const labels = item.labels
  return {
    ok: true,
    kind: item.kind,
    item,
    body: o.body ?? { text: 'תיאור **מודגש** של הבעיה', truncated: false },
    commentsTotal: o.commentsTotal ?? 2,
    relations: o.relations ?? { parent: null, subIssues: { total: 0, completed: 0, items: [], truncated: false }, blockedBy: [], blocking: [], truncated: false },
    linkedPrs: o.linkedPrs ?? [],
    closingIssues: [],
    history: o.history ?? { items: [{ id: 'h1', type: 'LabeledEvent', at: '2026-11-01T10:00:00Z', actor: 'ypl', text: 'נוספה התווית "bug"' }], truncated: false },
    ownLog: o.ownLog ?? [],
    report: o.report ?? null,
    actions: { available: actionList(available), unavailable: (o.unavailable ?? []).map((u) => ({ id: u.id, label: ALL[u.id] || u.id, reason: u.reason })) },
    expected: {
      'set-labels': [...labels].sort(), 'set-pr-labels': [...labels].sort(), assign: ['dana'], 'assign-self': ['dana'], 'release-task': { assignees: ['dana'], claim: null }, 'claim-task': null, 'approve-claim': null,
      'set-priority': 'High', 'set-effort': null, 'set-status': 'בעבודה', 'set-area': 'חיפוש', 'set-issue-type': 'Bug', 'set-milestone': null, 'add-to-project': true,
      'link-pr-to-issue': [], 'unlink-pr-from-issue': [], 'link-sub-issue': null, 'unlink-sub-issue': 'otzaria#7', 'transfer-issue': 'otzaria', 'clone-issue': item.updatedAt, 'split-issue': null, 'create-subtask': null,
      'request-reviewer': [], 'set-pr-assignees': [], 'toggle-pr-draft': 'ready', ...(o.expected || {}),
    },
    repoMeta: o.repoMeta === undefined ? {
      labels: [{ name: 'bug', color: 'd73a4a' }, { name: 'enhancement', color: 'a2eeef' }, { name: 'from-app', color: 'fbca04' }],
      labelsTruncated: false, milestones: [{ number: 4, title: '1.10.0', dueOn: null }], milestonesTruncated: false, protectedLabels: ['from-app', 'auto-report'],
    } : o.repoMeta,
    transferTargets: o.transferTargets ?? [{ repo: 'otzaria-library', repoHe: 'ספריית אוצריא', archived: false, fork: false, private: false, active: true }, { repo: 'old-repo', repoHe: 'ישן', archived: true, fork: false, private: false, active: false }],
    viewer: o.viewer ?? { login: 'ypl', hasRole: true, permission: 'maintain' },
    writeMode: o.writeMode ?? { actionsEnabled: true, dryRun: false },
    updatedAt: item.updatedAt,
    fetchedAt: '2026-11-29T12:00:00Z',
  }
}

const json = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body })

/**
 * fetch מדומה. details — תשובת הפרטים (או פונקציה שמחזירה אותה בכל קריאה); comments — מערך עמודי תגובות;
 * actions — (body) => ({status, body}) | Promise. calls: כל הקריאות (url, init, body).
 */
export function createFetch({ details, comments = [], actions = () => ({ status: 200, body: { ok: true, result: 'done', message: 'בוצע.', done: [] } }), detailsStatus = 200 } = {}) {
  const calls = []
  let commentPage = 0
  const fn = async (url, init = {}) => {
    const u = String(url)
    const body = init.body ? JSON.parse(init.body) : null
    calls.push({ url: u, init, body })
    if (u.startsWith('/api/developers/work/issue') && u.includes('part=comments')) {
      const page = comments[commentPage] ?? { items: [], total: 0, next: null }
      commentPage += 1
      return json(200, { ok: true, comments: { total: page.total ?? page.items.length, items: page.items, hasMore: Boolean(page.next), next: page.next ?? null } })
    }
    if (u.startsWith('/api/developers/work/issue')) {
      if (detailsStatus !== 200) return json(detailsStatus, { error: 'not_found', message: 'המשימה לא נמצאה, או שאין לך גישה אליה. ייתכן שהועברה למאגר אחר.' })
      return json(200, typeof details === 'function' ? details(u) : details)
    }
    if (u === '/api/developers/actions') {
      const out = await actions(body, calls)
      return json(out.status, out.body)
    }
    throw new Error(`unexpected fetch ${u}`)
  }
  fn.calls = calls
  fn.posts = () => calls.filter((c) => c.url === '/api/developers/actions').map((c) => c.body)
  fn.detailsCalls = () => calls.filter((c) => c.url.startsWith('/api/developers/work/issue') && !c.url.includes('part=comments'))
  return fn
}
