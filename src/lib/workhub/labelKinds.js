/**
 * סוג כל תווית (סיווג, מצב עבודה, תפעולית, מקור דיווח, פלטפורמה, בקרה ואבטחה, אחר) — קריאה בלבד מקובץ הנתונים
 * src/data/workhub/label-kinds.json שנגזר מ-label-taxonomy.json של ביקורת הארגון (הנתונים מוזרקים: המודול טהור).
 * האתר לא יוצר, משנה או מוחק תוויות; "untouchable" (תפעוליות/בקרה) מוצגות אבל לא ניתנות לעריכה מהממשק.
 * תווית לא מוכרת => 'other' (לא מנחשים).
 *
 * @param {{ kinds: string[], labels: Record<string,string>, untouchable: string[] }} data
 */
export function createLabelKinds(data) {
  const byName = new Map(Object.entries(data.labels).map(([name, kind]) => [name.toLowerCase(), kind]))
  const untouchable = new Set(data.untouchable.map((n) => n.toLowerCase()))
  return Object.freeze({
    kinds: Object.freeze([...data.kinds]),
    /** name→kind, מוכן ל-createModelContext({ labelKinds }) */
    map: Object.freeze({ ...data.labels }),
    kindOf: (name) => byName.get(String(name ?? '').toLowerCase()) ?? 'other',
    isUntouchable: (name) => untouchable.has(String(name ?? '').toLowerCase()),
  })
}
