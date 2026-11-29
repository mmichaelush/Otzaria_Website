/**
 * רשומות יומן פעולה של מנוע הכללים: מי / מה / למה / האם dry-run. נבנות מרשימה לבנה של שדות — אף פעם לא מעתיקים
 * פריט שלם, ולכן אין בהן טקסט משתמש, טוקנים או נתונים אישיים. ערכי מחרוזת קצרים ומנוקים מדפוסי טוקן.
 */
const TOKEN_RE = /\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|Bearer\s+[A-Za-z0-9._-]{20,})\b/g
const clip = (v, n = 200) => (typeof v === 'string' ? v.replace(TOKEN_RE, '[redacted]').slice(0, n) : v)

const OUTCOMES = Object.freeze(['planned', 'applied', 'noop', 'skipped', 'blocked', 'conflict-lost', 'conflict', 'killed', 'info'])

/**
 * @param {object} p
 * @returns {object} רשומה שטוחה, JSON-serializable
 */
export function logEntry(p) {
  const outcome = OUTCOMES.includes(p.outcome) ? p.outcome : 'info'
  const value = p.value && typeof p.value === 'object' ? clip(JSON.stringify(p.value), 300) : clip(p.value ?? null)
  return {
    at: p.at ?? new Date().toISOString(),
    kind: p.kind || 'rule-action',
    ruleId: clip(p.ruleId ?? null, 80),
    rulesVersion: clip(p.rulesVersion ?? null, 40),
    itemKey: clip(p.itemKey ?? null, 120),
    nodeId: clip(p.nodeId ?? null, 80),
    actionType: clip(p.actionType ?? null, 40),
    target: clip(p.target ?? null, 60),
    value,
    outcome,
    reasonCode: clip(p.reasonCode ?? null, 60),
    reasonHe: clip(p.reasonHe ?? null, 300),
    dryRun: p.dryRun !== false,
    mode: clip(p.mode ?? null, 20),
    depth: Number.isInteger(p.depth) ? p.depth : null,
    // מי: המערכת (כללים), ובשם מי הופעלה (login של מתחזק שהריץ תצוגה/החלה), אם ידוע
    actor: { kind: p.actorKind || 'workrules', triggeredBy: clip(p.triggeredBy ?? null, 60) },
    idempotencyKey: clip(p.idempotencyKey ?? null, 64),
  }
}

/** מוסיף לרשימה ושולח ל-logger (אם יש). ה-logger מקבל מחרוזת JSON בלבד */
export function createLogSink(logger = null) {
  const entries = []
  return {
    entries,
    add(partial) {
      const e = logEntry(partial)
      entries.push(e)
      if (logger) (e.outcome === 'blocked' || e.outcome === 'conflict' || e.outcome === 'conflict-lost' ? logger.warn : logger.info)?.('[workrules]', JSON.stringify(e))
      return e
    },
  }
}
