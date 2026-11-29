/**
 * כל פעולות אזור המפתחים: #330 (definitions.js) + ההרחבות (definitionsExt.js). ה-handler וה-availability קוראים מכאן.
 * ה-IDs של ההרחבות אינם מתנגשים עם #330 (נבדק בבדיקה). לפעולות של #330 מצורף כאן (בלי לשנות את definitions.js)
 * המטא-נתון לממשק: על איזה סוג פריט הן חלות ובאיזו קבוצה מוצגות.
 * approve-transfer של #330 נשארת כפי שהיא; transfer-issue (definitionsExt.js) היא ההעברה המלאה (תצוגה מקדימה, בדיקת
 * Issues כבויים/פרטיות, עדכון דיווח ולוח). triage-decision ו-link-report פועלות על דיווח/המלצה, לא על פריט עבודה — לא מוצגות ב-availability.
 */
import { ACTIONS } from './definitions.js'
import { EXT_ACTIONS } from './definitionsExt.js'

const ISSUE = { kinds: ['issue'], open: true }
const UI_META = {
  assign: { appliesTo: ISSUE, group: 'assign' },
  'set-labels': { appliesTo: ISSUE, group: 'fields' },
  'set-priority': { appliesTo: ISSUE, group: 'fields' },
  'set-area': { appliesTo: ISSUE, group: 'fields' },
  'set-status': { appliesTo: ISSUE, group: 'fields' },
}
const base = Object.fromEntries(Object.entries(ACTIONS).map(([id, def]) => [id, UI_META[id] ? { ...def, ...UI_META[id] } : def]))

export const ALL_ACTIONS = Object.freeze({ ...base, ...EXT_ACTIONS })
export const ALL_ACTION_IDS = Object.freeze(Object.keys(ALL_ACTIONS))
