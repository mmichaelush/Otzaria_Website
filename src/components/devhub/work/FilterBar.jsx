'use client'

import Button from '@/components/ui/Button'
import SearchField from '@/components/ui/SearchField'
import SegmentedControl from '@/components/ui/SegmentedControl'
import { GROUP_VALUES } from '@/lib/workhub/filters'
import { GROUP_LABELS, STATE_FILTER_LABELS } from '@/lib/workhub/labels'
import { SelectField } from './FormBits'
import { fmt } from './messages'

const STATE_OPTIONS = ['open', 'closed', 'all'].map((value) => ({ value, label: STATE_FILTER_LABELS[value] }))
const GROUP_OPTIONS = GROUP_VALUES.map((value) => ({ value, label: GROUP_LABELS[value] }))

/**
 * שורת הכלים של הרשימה: חיפוש חופשי (עברית ואנגלית, "#123", "repo#123"), פתוחים / סגורים / הכול, קיבוץ, מסננים נוספים, וניקוי.
 * leading / trailing — משבצות לבורר המאגרים ולתצוגות השמורות / עמודות / שיתוף (מורכבות ב-HubShell).
 * שינויי q נכתבים בכתובת ב-replace (בלי רשומת היסטוריה לכל הקלדה); שאר השינויים — push.
 *
 * @param {{ filters: object, onChange: (patch: object, opts?: { replace?: boolean }) => void, activeCount: number, advancedOpen: boolean,
 *   onToggleAdvanced: () => void, advancedId: string, onClear: () => void, leading?: import('react').ReactNode, trailing?: import('react').ReactNode,
 *   searchLabel?: string }} props
 */
export default function FilterBar({ filters, onChange, activeCount, advancedOpen, onToggleAdvanced, advancedId, onClear, leading, trailing, onSearch, hideState = false }) {
  return (
    <div role="search" aria-label="סינון הרשימה" className="flex flex-col gap-3">
      <div className="flex flex-wrap items-end gap-3">
        {leading}
        <SearchField
          label="חיפוש בפריטים (כותרת, מאגר, תוויות, אחראים, מספר)"
          placeholder="חיפוש: כותרת, תווית, #123…"
          value={filters.q}
          onSearch={onSearch}
          className="min-w-56 flex-1 basis-64"
        />
        {!hideState && <SegmentedControl label="מצב הפריטים" options={STATE_OPTIONS} value={filters.state} onChange={(state) => onChange({ state })} />}
        <SelectField label="קיבוץ" value={filters.group} onChange={(group) => onChange({ group })} options={GROUP_OPTIONS} className="w-44" />
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button
          variant={advancedOpen ? 'tonal' : 'outlined'}
          size="sm"
          icon="filter_list"
          aria-expanded={advancedOpen}
          aria-controls={advancedId}
          onClick={onToggleAdvanced}
        >
          מסננים ומיון{activeCount > 0 ? ` (${fmt(activeCount)})` : ''}
        </Button>
        {activeCount > 0 && <Button variant="text" size="sm" icon="filter_alt_off" onClick={onClear}>ניקוי מסננים</Button>}
        {trailing}
      </div>
    </div>
  )
}
