/** תאריך ושעה בעברית (שעון ישראל) */
export const when = (iso) => (iso ? new Intl.DateTimeFormat('he-IL', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Jerusalem' }).format(new Date(iso)) : '')
export const day = (iso) => (iso ? new Intl.DateTimeFormat('he-IL', { dateStyle: 'medium', timeZone: 'Asia/Jerusalem' }).format(new Date(iso)) : '')
