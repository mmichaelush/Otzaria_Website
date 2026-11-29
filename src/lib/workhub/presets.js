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
 */
import { defaultFilters, ME, NONE_VALUE } from './filters.js'

export const HUB_TABS = Object.freeze([
  { id: 'issues', label: 'כל האיסויים', kind: 'issues', filters: {}, needsIdentity: false, repoScope: 'selected' },
  { id: 'prs', label: 'כל ה-PRs', kind: 'prs', filters: {}, needsIdentity: false, repoScope: 'selected' },
  { id: 'my-tasks', label: 'המשימות שלי', kind: 'issues', filters: { assignees: [ME] }, needsIdentity: true, repoScope: 'selected' },
  { id: 'my-prs', label: 'ה-PRs שלי', kind: 'prs', filters: { assignees: [ME] }, needsIdentity: true, repoScope: 'selected' },
  { id: 'free', label: 'משימות פנויות', kind: 'issues', filters: { noAssignee: true }, needsIdentity: false, repoScope: 'selected' },
  { id: 'my-repos', label: 'המאגרים שבאחריותי', kind: 'issues', filters: {}, needsIdentity: true, repoScope: 'mine' },
  { id: 'triage', label: 'ממתינים לסיווג', kind: 'issues', filters: { waiting: ['triage'] }, needsIdentity: false, repoScope: 'selected' },
  { id: 'review', label: 'ממתינים לסקירה', kind: 'prs', filters: { waiting: ['reviewer'] }, needsIdentity: false, repoScope: 'selected' },
  { id: 'release', label: 'ממתינים להפצה', kind: 'issues', filters: { waiting: ['release'] }, needsIdentity: false, repoScope: 'selected' },
  { id: 'blocked', label: 'משימות חסומות', kind: 'issues', filters: { blocked: true }, needsIdentity: false, repoScope: 'selected' },
  { id: 'planning', label: 'תכנון גרסאות', kind: 'issues', filters: { group: 'version', versions: [] }, needsIdentity: false, repoScope: 'selected' },
  { id: 'done', label: 'הושלמו', kind: 'issues', filters: { state: 'closed' }, needsIdentity: false, repoScope: 'selected' },
])

export const DEFAULT_TAB = 'issues'
export const tabById = (id) => HUB_TABS.find((t) => t.id === id) || HUB_TABS.find((t) => t.id === DEFAULT_TAB)

/** מסנן מלא ללשונית: ברירות המחדל + ההגדרה המוקדמת */
export function filtersForTab(id) {
  return { ...defaultFilters(), ...tabById(id).filters }
}

export { NONE_VALUE }
