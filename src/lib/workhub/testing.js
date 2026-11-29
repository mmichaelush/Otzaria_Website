/**
 * עזרי בדיקות של לוח העבודה: פריט WorkItem מלא עם ברירות מחדל, ומחולל פריטים סינתטיים דטרמיניסטי.
 * לא נטען בקוד ייצור.
 */
import { resolveVersion } from './versions.js'

let seq = 0

/** WorkItem מלא; override דורס. version נבנה מ-milestoneTitle כשנמסר. */
export function makeItem(o = {}) {
  const repo = o.repo || 'otzaria'
  const number = o.number ?? ++seq
  const milestoneTitle = o.milestoneTitle
  const { milestoneTitle: _drop, ...rest } = o
  return {
    kind: 'issue', key: `${repo}#${number}`, nodeId: `I_${repo}_${number}`, repo, repoHe: o.repoHe || repo,
    repoActive: true, repoFork: false, repoArchived: false, number, title: `כותרת ${number}`, url: `https://github.com/Otzaria/${repo}/issues/${number}`,
    state: 'open', stateReason: null, author: 'dana', source: 'human', labels: [], labelKinds: {}, assignees: [], maintainers: [],
    issueType: null, priority: null, effort: null, area: null, status: null,
    milestone: milestoneTitle ? { title: milestoneTitle, dueOn: null, number: 1 } : null,
    version: milestoneTitle ? resolveVersion({ repo, milestoneTitle }) : null,
    createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-02T00:00:00Z', closedAt: null, commentsCount: 0,
    waitingOn: 'none', blocked: false, blockedBy: [], parent: null, subIssues: null, linkedPrs: [], closingIssues: [],
    reportLink: null, claim: null, incomplete: [],
    ...rest,
  }
}

/** PRNG דטרמיניסטי (mulberry32) */
export function rng(seed = 1) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const REPOS = ['otzaria', 'otzaria-library', 'Otzaria_Website', 'OtzariaLinker', 'otzaria-icons', 'otzaria-plugin-validator', 'responsa', 'search-engine']
const HE_WORDS = ['חיפוש', 'ספרייה', 'עיצוב', 'קובץ', 'תוסף', 'הדפסה', 'סימניות', 'גופן', 'עדכון', 'שגיאה', 'תצוגה', 'מפרשים', 'לחצן', 'קריסה']
const EN_WORDS = ['search', 'crash', 'pdf', 'dark mode', 'update', 'export', 'bookmark', 'font', 'sync', 'plugin']
const LABELS = ['bug', 'enhancement', 'good first issue', 'help wanted', 'documentation', 'question', 'duplicate', 'ui', 'performance', 'search']
const PEOPLE = ['dana', 'ypl', 'menase', 'yossi', 'rachel', 'avi', 'noa', 'eli']
const MILESTONES = [null, null, 'v1.9', 'v1.10', 'v1.10.0-rc.1', 'v1.11', 'אוצריא 2', 'Backlog', 'v1.10.0-beta.2']
const STATUSES = [null, 'ממתין לסיווג', 'ממתין למידע', 'מוכן לטיפול', 'בעבודה', 'בסקירה', 'הושלם']
const PRIORITIES = [null, null, 'P0', 'P1', 'P2', 'P3']
const WAITING = ['none', 'maintainer', 'author', 'reviewer', 'ci', 'triage', 'info', 'release']

/** n פריטים סינתטיים (issues ו-PR מעורבבים), דטרמיניסטי לפי seed */
export function syntheticItems(n, seed = 7) {
  const r = rng(seed)
  const pick = (arr) => arr[Math.floor(r() * arr.length)]
  const out = []
  for (let i = 1; i <= n; i += 1) {
    const repo = pick(REPOS)
    const kind = r() < 0.25 ? 'pr' : 'issue'
    const created = Date.UTC(2025, 0, 1) + Math.floor(r() * 700) * 864e5
    const state = r() < 0.55 ? 'open' : 'closed'
    const ms = pick(MILESTONES)
    out.push(makeItem({
      kind, repo, repoHe: repo === 'otzaria' ? 'אוצריא' : repo, number: i,
      title: `${pick(HE_WORDS)} ${pick(EN_WORDS)} ${pick(HE_WORDS)} ${i}`,
      state, author: pick(PEOPLE), source: pick(['human', 'human', 'human', 'automation', 'agent']),
      labels: [pick(LABELS), ...(r() < 0.4 ? [pick(LABELS)] : [])],
      assignees: r() < 0.5 ? [pick(PEOPLE)] : [],
      issueType: pick([null, 'Bug', 'Feature', 'Task']),
      priority: pick(PRIORITIES), status: pick(STATUSES), area: pick([null, 'PDF', 'חיפוש', 'ספרייה ונתונים', 'אתר']),
      milestoneTitle: ms, createdAt: new Date(created).toISOString(), updatedAt: new Date(created + Math.floor(r() * 300) * 864e5).toISOString(),
      closedAt: state === 'closed' ? new Date(created + 5 * 864e5).toISOString() : null,
      commentsCount: Math.floor(r() * 20), waitingOn: pick(WAITING), blocked: r() < 0.05,
      linkedPrs: kind === 'issue' && r() < 0.2 ? [{ key: `${repo}#${i + 1}`, state: 'open', merged: false, draft: r() < 0.3, ci: 'passing', closes: true }] : [],
      draft: kind === 'pr' && r() < 0.3, merged: kind === 'pr' && state === 'closed' && r() < 0.7,
    }))
  }
  return out
}
