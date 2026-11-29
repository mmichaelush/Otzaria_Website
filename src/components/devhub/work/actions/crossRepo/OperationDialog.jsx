'use client'

import { useRef } from 'react'
import Dialog from '@/components/ui/Dialog'
import CloneFlow from './CloneFlow'
import SplitFlow from './SplitFlow'
import TransferFlow from './TransferFlow'

const TITLES = { transfer: 'העברה למאגר אחר', clone: 'שכפול למאגר אחר', split: 'פיצול לתתי-משימות', subtask: 'פתיחת תת-משימה' }

/**
 * הדיאלוג של שלוש הפעולות בין מאגרים (נפרדות בכוונה, כל אחת עם הסבר, תצוגה מקדימה, אישור ותוצאה).
 * העברה שהצליחה: החלונית שמאחור מתעדכנת ל"הועברה" רק עם סגירת הדיאלוג, כדי שהתוצאה (אזהרות, מה שרד) לא תיעלם מתחת לידיים.
 * @param {{ mode: 'transfer'|'clone'|'split'|'subtask', onClose: () => void, onMoved?: (t:any) => void }} props
 */
export default function OperationDialog({ mode, onClose, onMoved }) {
  const moved = useRef(null)
  const close = () => {
    if (moved.current) onMoved?.(moved.current)
    onClose()
  }
  return (
    <Dialog title={TITLES[mode]} onClose={close} bodyClassName="pt-2">
      {mode === 'transfer' && <TransferFlow onClose={close} onMoved={(t) => { moved.current = t }} />}
      {mode === 'clone' && <CloneFlow onClose={close} />}
      {mode === 'split' && <SplitFlow onClose={close} />}
      {mode === 'subtask' && <SplitFlow single onClose={close} />}
    </Dialog>
  )
}
