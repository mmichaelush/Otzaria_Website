'use client'

import { useState } from 'react'
import Button from '@/components/ui/Button'
import { ActionBox } from '../ActionUi'
import OperationDialog from '../crossRepo/OperationDialog'
import { useActions } from '../useActionRunner'

/** שלוש הפעולות בין מאגרים, בהסבר קצר ובכפתור נפרד לכל אחת (+ תת-משימה אחת). כל כפתור — רק אם הפעולה זמינה לפי ההרשאה */
export default function OperationsBox({ onMoved }) {
  const { isAvailable } = useActions()
  const [mode, setMode] = useState(null)
  const buttons = [
    ['transfer', 'transfer-issue', 'העברה', 'arrow_forward'],
    ['clone', 'clone-issue', 'שכפול', 'content_copy'],
    ['split', 'split-issue', 'פיצול', 'call_split'],
    ['subtask', 'create-subtask', 'פתיחת תת-משימה', 'add'],
  ].filter(([, id]) => isAvailable(id))
  if (!buttons.length) return null
  return (
    <ActionBox box="operations" title="פעולות בין מאגרים">
      <ul className="list-disc ps-5 text-body-sm text-on-surface-variant">
        <li><strong>העברה</strong> — אותה משימה עוברת למאגר אחר (מספר חדש; אי אפשר לבטל מהאתר).</li>
        <li><strong>שכפול</strong> — עותק חדש במאגר אחר; המקור נשאר פתוח.</li>
        <li><strong>פיצול</strong> — תתי-משימות במאגרים אחרים; המשימה הזו נשארת הורה פתוח.</li>
      </ul>
      <div className="flex flex-wrap gap-2">
        {buttons.map(([m, , label, icon]) => <Button key={m} variant="outlined" icon={icon} onClick={() => setMode(m)}>{label}</Button>)}
      </div>
      {mode && <OperationDialog mode={mode} onClose={() => setMode(null)} onMoved={onMoved} />}
    </ActionBox>
  )
}
