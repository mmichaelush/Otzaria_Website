/**
 * לשוניות מרכז העבודה — כל לשונית היא מסנן מוגדר מראש על אותה תשתית (filters.js), לא לוגיקה נפרדת.
 * החוזה בין הממשק (src/components/devhub/work) לבין הלוגיקה האישית/משימות פנויות (mine.js, freeTasks.js).
 *
 *   id        — מזהה יציב (ב-URL: ?tab=)
 *   label     — תווית בעברית (מקור יחיד; לא כותבים אותה בקומפוננטות)
 *   kind      — 'issues' | 'prs' (איזה סוג פריטים נטענים)
 *   filters   — כל מה שמעבר ל-defaultFilters() (עם '@me' לצופה)
 *   needsIdentity — דורש חשבון GitHub מקושר (אחרת מוצגת הודעת קישור, לא רשימה ריקה)
 *   repoScope — 'selected' (בורר המאגרים) | 'mine' (המאגרים שבאחריותי)
 *   source    — מאיפה הנתונים: 'work' (GET /api/developers/work לפי בורר המאגרים והמסננים) | 'mine' (GET /api/developers/work/mine?view=<mineView>;
 *               חיפוש בהיקף כל הארגון לפי החשבון המקושר — לא רק לפי תוויות, ולא תלוי בבורר המאגרים) | 'free' (…/work/mine?view=free)
 *   mineView  — רק עם source:'mine': tasks | prs | repos
 *
 * "המשימות שלי" ו"ה-PR שלי" אינם מסנן assignee: המשימות שתפסתי (claim) וה-PR שהתבקשה בהם סקירה ממני אינם משויכים אליי ב-GitHub.
 * הבחירה נעשית בשרת (mineFetch.js) ותתי-התצוגות (לפי גרסה, חסומות, ממתינות לי...) ב-mine.js; "משימות פנויות" — קבוצות ב-freeTasks.js.
 */
import { FREE_GROUPS } from './freeTasks.js'
import { defaultFilters, NONE_VALUE } from './filters.js'
import { MY_PR_VIEWS, MY_TASK_VIEWS } from './mine.js'

export const HUB_TABS = Object.freeze([
  { id: 'issues', label: 'כל האיסויים', kind: 'issues', filters: {}, needsIdentity: false, repoScope: 'selected', source: 'work' },
  { id: 'prs', label: 'כל ה-PRs', kind: 'prs', filters: {}, needsIdentity: false, repoScope: 'selected', source: 'work' },
  { id: 'my-tasks', label: 'המשימות שלי', kind: 'issues', filters: {}, needsIdentity: true, repoScope: 'selected', source: 'mine', mineView: 'tasks' },
  { id: 'my-prs', label: 'ה-PRs שלי', kind: 'prs', filters: {}, needsIdentity: true, repoScope: 'selected', source: 'mine', mineView: 'prs' },
  { id: 'free', label: 'משימות פנויות', kind: 'issues', filters: { noAssignee: true }, needsIdentity: false, repoScope: 'selected', source: 'free' },
  { id: 'my-repos', label: 'המאגרים שבאחריותי', kind: 'issues', filters: {}, needsIdentity: true, repoScope: 'mine', source: 'mine', mineView: 'repos' },
  { id: 'triage', label: 'ממתינים לסיווג', kind: 'issues', filters: { waiting: ['triage'] }, needsIdentity: false, repoScope: 'selected', source: 'work' },
  { id: 'review', label: 'ממתינים לסקירה', kind: 'prs', filters: { waiting: ['reviewer'] }, needsIdentity: false, repoScope: 'selected', source: 'work' },
  { id: 'release', label: 'ממתינים להפצה', kind: 'issues', filters: { waiting: ['release'] }, needsIdentity: false, repoScope: 'selected', source: 'work' },
  { id: 'blocked', label: 'משימות חסומות', kind: 'issues', filters: { blocked: true }, needsIdentity: false, repoScope: 'selected', source: 'work' },
  { id: 'planning', label: 'תכנון גרסאות', kind: 'issues', filters: { group: 'version', versions: [] }, needsIdentity: false, repoScope: 'selected', source: 'work' },
  { id: 'done', label: 'הושלמו', kind: 'issues', filters: { state: 'closed' }, needsIdentity: false, repoScope: 'selected', source: 'work' },
])

export const DEFAULT_TAB = 'issues'
export const tabById = (id) => HUB_TABS.find((t) => t.id === id) || HUB_TABS.find((t) => t.id === DEFAULT_TAB)

/** מסנן מלא ללשונית: ברירות המחדל + ההגדרה המוקדמת */
export function filtersForTab(id) {
  return { ...defaultFilters(), ...tabById(id).filters }
}

/**
 * תתי-התצוגות הסטטיות של לשונית (בלי מונים; המונים ב-mineViewDescriptors / groupFreeTasks.counts מהתשובה):
 * "המשימות שלי", "ה-PR שלי" ו"משימות פנויות". לשוניות אחרות — מערך ריק.
 * @returns {{ id: string, label: string, hint?: string }[]}
 */
export function subViewsOfTab(id) {
  if (id === 'my-tasks') return MY_TASK_VIEWS.map(({ id: v, label, filters }) => ({ id: v, label, filters: { ...filters } }))
  if (id === 'my-prs') return MY_PR_VIEWS.map(({ id: v, label, filters }) => ({ id: v, label, filters: { ...filters } }))
  if (id === 'free') return FREE_GROUPS.map((g) => ({ ...g }))
  return []
}

export { NONE_VALUE }
