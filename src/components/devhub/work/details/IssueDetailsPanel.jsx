'use client'
/**
 * חלונית פרטי איסו/PR — מקום שמור. המימוש המלא (תוכן, תגובות, פעולות) יחליף את הקובץ הזה.
 * חוזה: <IssueDetailsPanel item={WorkItem} viewer={{ login, canWrite }} onClose={() => void} onChanged={() => void} />
 */
export default function IssueDetailsPanel({ item, onClose }) {
  if (!item) return null
  return (
    <aside aria-label="פרטי המשימה" dir="rtl" className="p-4">
      <button type="button" onClick={onClose}>סגירה</button>
      <h2>{item.title}</h2>
    </aside>
  )
}
