/**
 * תוצאת פעולה בממשק — טהור (נבדק ב-outcome.test.js). שני כללים:
 *  1. "בוצע" רק כשהשרת החזיר ok:true ו-result:'done'. תצוגה מקדימה (dry-run), noop ותשובה לא ברורה לעולם אינן "בוצע".
 *  2. עדכון אופטימי של התצוגה — רק אחרי תוצאה כזו (applyOptimistic), ותמיד מתחלף במה שנטען מחדש מהשרת.
 */

export const DRY_RUN_TEXT = 'תצוגה מקדימה בלבד — לא נכתב ל-GitHub'

/**
 * @typedef {'done'|'dry-run'|'noop'|'conflict'|'claim-lost'|'moved'|'refused'|'denied'|'rate-limited'|'partial'|'uncertain'|'error'} OutcomeKind
 * @typedef {{ kind: OutcomeKind, message: string, status: number, body: any, writes: boolean, retryable: boolean, current?: any, warnings?: any[], plan?: any[], preview?: any, partial?: any, holder?: string|null }} Outcome
 */

const CLAIM_CODES = new Set(['claim_held', 'claim_lost', 'claim_unavailable'])
const UNCERTAIN_CODES = new Set(['execution_unknown', 'action_in_progress', 'busy', 'server_error'])

/** @returns {Outcome} */
export function classifyResponse(status, body) {
  const b = body && typeof body === 'object' ? body : {}
  const message = typeof b.message === 'string' && b.message ? b.message : ''
  const out = (kind, text, extra = {}) => ({ kind, message: text || message, status, body: b, writes: kind === 'done' || kind === 'partial' || kind === 'uncertain', retryable: false, ...extra })
  if (status === 0) return out('uncertain', 'אין חיבור לשרת, ולא ידוע אם הפעולה בוצעה. בדקו את המצב ב-GitHub לפני ניסיון חדש.', { retryable: true })
  if (b.ok === true && b.result === 'done') return out('done', b.replay ? 'כבר בוצע (אותה בקשה נשלחה קודם).' : 'בוצע ב-GitHub.', { warnings: b.warnings || [] })
  if (b.ok === true && b.result === 'dry-run') return out('dry-run', DRY_RUN_TEXT, { plan: b.plan || [], preview: b.preview ?? null })
  if (b.ok === true && b.result === 'noop') return out('noop', 'הערך כבר כזה — לא נשלח דבר.', { current: b.current })
  if (status === 409 && b.error === 'conflict') return out('conflict', 'מישהו שינה את זה בינתיים. רעננו את הפרטים ובדקו שוב לפני שמשנים.', { current: b.current })
  if (status === 409 && CLAIM_CODES.has(b.error)) return out('claim-lost', message, { holder: b.holder ?? null })
  if (status === 409 && b.error === 'moved') return out('moved', message)
  if (b.error === 'partial_failure') return out('partial', message, { partial: b.partial ?? null, retryable: true })
  if (status === 403) return out('denied', message || 'אין לך הרשאה לבצע את הפעולה הזו.')
  if (status === 429) return out('rate-limited', message || 'יותר מדי פעולות בזמן קצר. נסו שוב בעוד דקה.', { retryable: true })
  if (b.uncertain === true || UNCERTAIN_CODES.has(b.error)) return out('uncertain', message || 'לא ניתן לאמת אם הפעולה הושלמה. בדקו ב-GitHub לפני ניסיון חדש.', { retryable: true })
  if (status === 409 || status === 404 || status === 400) return out('refused', message || 'הפעולה לא בוצעה.')
  return out('error', message || 'הפעולה נכשלה.', { retryable: status >= 500 })
}

// ===================================================================================== עדכון אופטימי

const PRIORITY_P = { Urgent: 'P0', High: 'P1', Medium: 'P2', Low: 'P3' }
const sorted = (xs) => [...new Set(xs)].sort()
const withoutLogin = (xs, login) => (xs || []).filter((x) => x.toLowerCase() !== String(login).toLowerCase())

/**
 * החלת פעולה שבוצעה בפועל על הפרטים שמוצגים (ועל ה-expected, כדי ששינוי שני לא ייתקל בהתנגשות מדומה לפני הרענון).
 * רק פעולות פשוטות; קישורים / העברה / שכפול / פיצול — מחכים לטעינה מחדש.
 * @param {any} details  תשובת השרת
 * @param {string} id
 * @param {object} req  גוף הבקשה שנשלחה
 * @returns {any} details חדש (לא משנה את הקלט)
 */
export function applyOptimistic(details, id, req) {
  const item = { ...details.item }
  const expected = { ...details.expected }
  const me = details.viewer?.login
  const setAssignees = (list) => {
    item.assignees = list
    expected.assign = sorted(list)
    expected['assign-self'] = sorted(list)
    expected['release-task'] = { ...(expected['release-task'] || { claim: null }), assignees: sorted(list) }
  }
  switch (id) {
    case 'set-labels': case 'set-pr-labels': {
      const next = sorted([...item.labels.filter((l) => !req.remove.includes(l)), ...req.add])
      item.labels = next
      expected['set-labels'] = next
      expected['set-pr-labels'] = next
      break
    }
    case 'assign': setAssignees(sorted([...(item.assignees || []), req.assignee])); break
    case 'assign-self': if (me) setAssignees(sorted([...(item.assignees || []), me])); break
    case 'release-task': {
      const target = req.assignee || me
      if (target) setAssignees(withoutLogin(item.assignees, target))
      break
    }
    case 'set-priority': item.priority = PRIORITY_P[req.value] ?? item.priority; expected[id] = req.value; break
    case 'set-effort': item.effort = req.value; expected[id] = req.value; break
    case 'set-status': item.status = req.value; expected[id] = req.value; break
    case 'set-area': item.area = req.value; expected[id] = req.value; break
    case 'set-issue-type': item.issueType = req.value; expected[id] = req.value; break
    case 'set-milestone': {
      const m = (details.repoMeta?.milestones || []).find((x) => x.number === req.value)
      item.milestone = m ? { title: m.title, dueOn: m.dueOn, number: m.number } : null
      expected[id] = req.value
      break
    }
    case 'toggle-pr-draft': item.draft = req.value === 'draft'; expected[id] = req.value; break
    case 'add-to-project': expected[id] = true; break
    case 'claim-task': if (me) { item.claim = { by: me, at: new Date().toISOString(), source: 'claim' }; expected['claim-task'] = me; expected['approve-claim'] = me; expected['handover-claim'] = me } break
    default: return details
  }
  return { ...details, item, expected }
}
