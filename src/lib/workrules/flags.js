/**
 * מתגי מנוע כללי העבודה (מפרט §13) — הכול כבוי / בטוח כברירת מחדל. טהור (מקבל env).
 *
 * DEVELOPER_HUB_WORKRULES_ENABLED   — מתג ראשי של ממשק הכללים (רשימה + תצוגה מקדימה). כבוי = ה-API מחזיר 404.
 *                                     דורש גם DEVELOPER_HUB_ENABLED.
 * DEVELOPER_HUB_WORKRULES_KILL      — מתג כיבוי: כל ערך שאינו ריק/0/false/off/no מדליק אותו (כשל בטוח: ערך לא
 *                                     מוכר = כבוי המנוע). דלוק = אף כלל לא מתבצע ואף תוכנית אינה ניתנת להחלה;
 *                                     התצוגה המקדימה (קריאה בלבד) ממשיכה לעבוד ומסמנת killSwitch:true.
 * DEVELOPER_HUB_WORKRULES_DRY_RUN   — dry-run גלובלי: פועל אלא אם כובה במפורש (0/false/off). בנוסף חל
 *                                     DEVELOPER_HUB_ACTIONS_DRY_RUN של חבילת הפעולות — כתיבה אפשרית רק כששניהם כבויים.
 * DEVELOPER_HUB_WORKRULES_MAX_DEPTH — עומק שרשרת מרבי של כללים שמופעלים מאירוע שכלל יצר (ברירת מחדל 1 = בלי שרשרת; 1..3)
 * DEVELOPER_HUB_WORKRULES_BULK_SECRET — סוד לחתימת אסימון האישור של פעולת הכמות. בלעדיו אי אפשר לאשר פעולת כמות.
 */
import { isDevhubEnabled } from '../devhub/flags.js'
import { actionsWriteToken, isActionsEnabled, isDryRunForced } from '../devhubActions/flags.js'

const on = (v) => v === '1' || String(v).toLowerCase() === 'true'
const off = (v) => ['0', 'false', 'off', 'no', ''].includes(String(v ?? '').trim().toLowerCase())

export const DEFAULT_MAX_DEPTH = 1

export function isWorkrulesEnabled(env = process.env) {
  return isDevhubEnabled(env) && on(env.DEVELOPER_HUB_WORKRULES_ENABLED)
}

/** מתג כיבוי: כל ערך לא-ריק שאינו שלילי מפעיל אותו */
export function isKillSwitchOn(env = process.env) {
  return !off(env.DEVELOPER_HUB_WORKRULES_KILL)
}

/** dry-run של המנוע: פועל אלא אם כובה במפורש */
export function isWorkrulesDryRun(env = process.env) {
  return !['0', 'false', 'off'].includes(String(env.DEVELOPER_HUB_WORKRULES_DRY_RUN ?? '').trim().toLowerCase())
}

/** dry-run אפקטיבי: של המנוע, או של חבילת הפעולות (שדרכה עוברת כל כתיבה) */
export function isEffectiveDryRun(env = process.env) {
  return isWorkrulesDryRun(env) || isDryRunForced(env)
}

export function maxDepth(env = process.env) {
  const n = Number.parseInt(env.DEVELOPER_HUB_WORKRULES_MAX_DEPTH, 10)
  return Number.isInteger(n) ? Math.min(3, Math.max(1, n)) : DEFAULT_MAX_DEPTH
}

export function bulkSecret(env = process.env) {
  return (env.DEVELOPER_HUB_WORKRULES_BULK_SECRET || '').trim() || null
}

/** האם מותר בכלל לכתוב: חבילת הפעולות דלוקה, יש טוקן כתיבה, אין dry-run ואין מתג כיבוי */
export function canWrite(env = process.env) {
  return isActionsEnabled(env) && Boolean(actionsWriteToken(env)) && !isEffectiveDryRun(env) && !isKillSwitchOn(env)
}

/** תמונת הדגלים לתשובת ה-API והיומן (בלי ערכי סוד) */
export function flagsSnapshot(env = process.env) {
  return {
    enabled: isWorkrulesEnabled(env), killSwitch: isKillSwitchOn(env), dryRun: isEffectiveDryRun(env),
    actionsEnabled: isActionsEnabled(env), writeAllowed: canWrite(env), maxDepth: maxDepth(env),
  }
}
