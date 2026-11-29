/**
 * סכמת כלל עבודה (מפרט §13) ואימות קובץ ההגדרות (rules.default.json). טהור.
 *
 * כלל:
 *   { id, nameHe, descriptionHe, priority, enabled, dryRun, appliesTo: 'new-only' | 'existing', conditions, actions }
 *   priority — סדר ההכרעה: מספר נמוך = קודם = מנצח בהתנגשות (שוויון: לפי id, אלפביתי). מתועד גם ב-engine.js.
 *   appliesTo 'new-only' — רק על issues חדשים; 'existing' — רק בפעולת כמות נפרדת ומאושרת (bulk.js), לעולם לא אוטומטית.
 *
 * תנאים (כולם ב-AND; לפחות אחד חובה — כלל בלי תנאי לא מתקבל, כדי שלא יתאים לכל דבר):
 *   repo        'otzaria' | ['otzaria', ...]
 *   label       תווית אחת
 *   labels      { all: [...], any: [...], none: [...] }  — כמה תוויות
 *   repoLabel   { repo, label } | [{ repo, label }, ...]  — צירוף מאגר+תווית (OR בין הזוגות)
 *   issueType   'Bug' | ['Bug', ...]
 *   area        תחום קיים של ה-issue (PROJECT_AREAS)
 *   reportSource 'app' | 'forum' | 'website' | 'github'
 *   itemSource  'human' | 'automation' | 'agent' (מי יצר, מ-WorkItem.source)
 *
 * פעולות:
 *   route-to-maintainer { maintainers?: [login] }   ניתוב לתור המתחזק האחראי — לא שיוך!
 *   assign-developer    { login }                   שיוך מפתח (assignee) — הדבר היחיד שהופך משימה ל"נלקחה"
 *   add-label           { label }
 *   set-area            { value }
 *   set-priority        { value }                   Urgent / High / Medium / Low
 *   set-work-stage      { value }                   רק שלבים לפני עבודה בפועל (RULE_SETTABLE_STAGES)
 *   add-to-project
 */
import { createHash } from 'node:crypto'
import { GITHUB_LOGIN_RE } from '../devhub/visibility.js'
import { PRIORITIES, PROJECT_AREAS } from '../devhub/projectFields.js'
import { RULE_SETTABLE_STAGES } from '../workflow/stages.js'

export const APPLIES_TO = Object.freeze(['new-only', 'existing'])
export const REPORT_SOURCES = Object.freeze(['app', 'forum', 'website', 'github'])
export const ITEM_SOURCES = Object.freeze(['human', 'automation', 'agent'])
export const ISSUE_TYPES = Object.freeze(['Bug', 'Feature', 'Task'])
export const ACTION_TYPES = Object.freeze(['route-to-maintainer', 'assign-developer', 'add-label', 'set-area', 'set-priority', 'set-work-stage', 'add-to-project'])
export const CONDITION_KEYS = Object.freeze(['repo', 'label', 'labels', 'repoLabel', 'issueType', 'area', 'reportSource', 'itemSource'])
export const MAX_ACTIONS_PER_RULE = 10
export const MAX_RULES = 200

const ID_RE = /^[a-z0-9][a-z0-9-]{1,60}$/
const REPO_RE = /^(?!\.{1,2}$)[A-Za-z0-9._-]{1,100}$/
const LABEL_RE = /^[^\u0000-\u001f,]{1,50}$/
const HEBREW_RE = /[֐-׿]/

const list = (v) => (Array.isArray(v) ? v : v == null ? [] : [v])
const isStr = (v) => typeof v === 'string' && v.length > 0

function validateConditions(c, err) {
  if (!c || typeof c !== 'object' || Array.isArray(c)) return err('conditions: נדרש אובייקט')
  const keys = Object.keys(c)
  const unknown = keys.filter((k) => !CONDITION_KEYS.includes(k))
  if (unknown.length) err(`conditions: תנאי לא מוכר: ${unknown.join(', ')}`)
  if (!keys.length) err('conditions: חובה לפחות תנאי אחד (כלל בלי תנאי היה מתאים לכל דבר)')
  const strings = (name, vals, re) => { for (const v of vals) if (!isStr(v) || (re && !re.test(v))) err(`conditions.${name}: ערך לא תקין`) }
  if ('repo' in c) { const v = list(c.repo); if (!v.length) err('conditions.repo: ריק'); strings('repo', v, REPO_RE) }
  if ('label' in c) { if (Array.isArray(c.label)) err('conditions.label: תווית אחת (לכמה — labels)'); strings('label', list(c.label), LABEL_RE) }
  if ('labels' in c) {
    const l = c.labels
    if (!l || typeof l !== 'object' || Array.isArray(l)) err('conditions.labels: נדרש {all?, any?, none?}')
    else {
      const bad = Object.keys(l).filter((k) => !['all', 'any', 'none'].includes(k))
      if (bad.length) err(`conditions.labels: מפתח לא מוכר: ${bad.join(', ')}`)
      if (!Object.keys(l).length) err('conditions.labels: ריק')
      for (const k of ['all', 'any', 'none']) if (k in l) { if (!Array.isArray(l[k]) || !l[k].length) err(`conditions.labels.${k}: רשימה לא ריקה`); else strings(`labels.${k}`, l[k], LABEL_RE) }
    }
  }
  if ('repoLabel' in c) {
    const pairs = list(c.repoLabel)
    if (!pairs.length) err('conditions.repoLabel: ריק')
    for (const p of pairs) if (!p || !REPO_RE.test(p.repo ?? '') || !LABEL_RE.test(p.label ?? '')) err('conditions.repoLabel: נדרש {repo, label} תקין')
  }
  if ('issueType' in c) for (const v of list(c.issueType)) if (!ISSUE_TYPES.includes(v)) err(`conditions.issueType: סוג לא מוכר: ${v}`)
  if ('area' in c) for (const v of list(c.area)) if (!PROJECT_AREAS.includes(v)) err(`conditions.area: תחום לא מוכר: ${v}`)
  if ('reportSource' in c) for (const v of list(c.reportSource)) if (!REPORT_SOURCES.includes(v)) err(`conditions.reportSource: מקור לא מוכר: ${v}`)
  if ('itemSource' in c) for (const v of list(c.itemSource)) if (!ITEM_SOURCES.includes(v)) err(`conditions.itemSource: מקור לא מוכר: ${v}`)
}

function validateAction(a, i, err) {
  const at = `actions[${i}]`
  if (!a || typeof a !== 'object') return err(`${at}: נדרש אובייקט`)
  if (!ACTION_TYPES.includes(a.type)) return err(`${at}: סוג פעולה לא מוכר: ${a.type}`)
  switch (a.type) {
    case 'route-to-maintainer':
      if (a.maintainers != null && (!Array.isArray(a.maintainers) || !a.maintainers.length || !a.maintainers.every((l) => typeof l === 'string' && GITHUB_LOGIN_RE.test(l)))) err(`${at}: maintainers צריך להיות רשימת שמות משתמש תקינים`)
      if ('login' in a || 'assignee' in a) err(`${at}: ניתוב אינו שיוך — אין login/assignee (לשיוך: assign-developer)`)
      break
    case 'assign-developer':
      if (typeof a.login !== 'string' || !GITHUB_LOGIN_RE.test(a.login)) err(`${at}: login לא תקין`)
      break
    case 'add-label':
      if (typeof a.label !== 'string' || !LABEL_RE.test(a.label)) err(`${at}: תווית לא תקינה`)
      break
    case 'set-area':
      if (!PROJECT_AREAS.includes(a.value)) err(`${at}: תחום לא מוכר: ${a.value}`)
      break
    case 'set-priority':
      if (!PRIORITIES.some((p) => p.value === a.value)) err(`${at}: עדיפות לא מוכרת: ${a.value}`)
      break
    case 'set-work-stage':
      if (!RULE_SETTABLE_STAGES.includes(a.value)) err(`${at}: שלב לא מותר לכלל (${RULE_SETTABLE_STAGES.join(' / ')}); שלבים שמבוססים על עובדות נקבעים רק בחישוב ההתקדמות`)
      break
    default:
  }
}

/** @returns {string[]} רשימת שגיאות בעברית (ריקה = תקין) */
export function validateRule(rule) {
  const errors = []
  const err = (m) => errors.push(m)
  if (!rule || typeof rule !== 'object' || Array.isArray(rule)) return ['כלל חייב להיות אובייקט']
  if (typeof rule.id !== 'string' || !ID_RE.test(rule.id)) err('id: אותיות לטיניות קטנות, ספרות ומקף (2–61 תווים)')
  if (!isStr(rule.nameHe) || !HEBREW_RE.test(rule.nameHe) || rule.nameHe.length > 80) err('nameHe: שם בעברית (עד 80 תווים)')
  if (!isStr(rule.descriptionHe) || !HEBREW_RE.test(rule.descriptionHe) || rule.descriptionHe.length > 400) err('descriptionHe: תיאור בעברית (עד 400 תווים)')
  if (!Number.isInteger(rule.priority) || rule.priority < 0 || rule.priority > 100000) err('priority: מספר שלם 0..100000 (נמוך = קודם = מנצח בהתנגשות)')
  if (typeof rule.enabled !== 'boolean') err('enabled: נדרש true/false')
  if (typeof rule.dryRun !== 'boolean') err('dryRun: נדרש true/false')
  if (!APPLIES_TO.includes(rule.appliesTo)) err(`appliesTo: ${APPLIES_TO.join(' / ')}`)
  validateConditions(rule.conditions, err)
  if (!Array.isArray(rule.actions) || !rule.actions.length) err('actions: נדרשת רשימה לא ריקה')
  else if (rule.actions.length > MAX_ACTIONS_PER_RULE) err(`actions: עד ${MAX_ACTIONS_PER_RULE} פעולות`)
  else rule.actions.forEach((a, i) => validateAction(a, i, err))
  const extra = Object.keys(rule).filter((k) => !['id', 'nameHe', 'descriptionHe', 'priority', 'enabled', 'dryRun', 'appliesTo', 'conditions', 'actions'].includes(k))
  if (extra.length) err(`שדות לא מוכרים: ${extra.join(', ')}`)
  return errors
}

/** קובץ הגדרות: { version, rules } — id ייחודי; שוויון priority מותר אבל מדווח כאזהרה (מוכרע לפי id) */
export function validateRuleset(config) {
  const errors = []
  const warnings = []
  if (!config || typeof config !== 'object') return { ok: false, errors: ['הגדרות הכללים חייבות להיות אובייקט'], warnings }
  if (!Number.isInteger(config.version) || config.version < 1) errors.push('version: מספר שלם ≥ 1')
  if (!Array.isArray(config.rules)) return { ok: false, errors: [...errors, 'rules: נדרשת רשימה'], warnings }
  if (config.rules.length > MAX_RULES) errors.push(`rules: עד ${MAX_RULES} כללים`)
  const seen = new Set()
  const byPriority = new Map()
  config.rules.forEach((r, i) => {
    for (const e of validateRule(r)) errors.push(`rules[${i}]${r?.id ? ` (${r.id})` : ''}: ${e}`)
    if (r?.id) {
      if (seen.has(r.id)) errors.push(`rules[${i}]: id כפול: ${r.id}`)
      seen.add(r.id)
      byPriority.set(r.priority, [...(byPriority.get(r.priority) || []), r.id])
    }
  })
  for (const [p, ids] of byPriority) if (ids.length > 1) warnings.push(`שוויון בעדיפות ${p}: ${ids.join(', ')} — מוכרע לפי id (אלפביתי)`)
  return { ok: errors.length === 0, errors, warnings }
}

/** גרסת הכללים לצורכי יומן ואסימון אישור: hash של התוכן הקנוני (סדר מפתחות קבוע) */
export function rulesVersion(config) {
  const canon = (v) => (Array.isArray(v) ? v.map(canon) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, canon(v[k])])) : v)
  return createHash('sha256').update(JSON.stringify(canon({ version: config?.version, rules: config?.rules }))).digest('hex').slice(0, 16)
}

/** סדר ההכרעה: priority עולה, ואז id (דטרמיניסטי בכל תהליך) */
export const compareRules = (a, b) => (a.priority - b.priority) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
