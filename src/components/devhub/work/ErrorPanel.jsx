'use client'

import Button from '@/components/ui/Button'
import ErrorState from '@/components/ui/ErrorState'
import Notice from '@/components/ui/Notice'
import { LOGIN_PATH, describeLoadError } from './messages'

const ICONS = { 401: 'lock', 403: 'lock', 404: 'search_off', 429: 'hourglass_top', 502: 'sync_problem', 503: 'cloud_off', 0: 'wifi_off' }

/**
 * שגיאת טעינה בעברית לפי קוד ה-HTTP (401 / 403 / 404 / 429 / 502 / 503), רשת ואופליין — עם "ניסיון חוזר" או "התחברות".
 * error.status === 0 → רשת (offline כשהדפדפן אומר שאין חיבור). full — מסך מלא (אין נתונים); אחרת — הודעה בתוך הרשימה (יש נתונים חלקיים).
 *
 * @param {{ error: { status?: number, code?: string, message?: string, offline?: boolean, retryAfterSec?: number|null }, onRetry?: () => void, retrying?: boolean, full?: boolean }} props
 */
export default function ErrorPanel({ error, onRetry, retrying = false, full = true }) {
  const info = describeLoadError(error)
  const callbackUrl = typeof window !== 'undefined' ? `${window.location.pathname}${window.location.search}` : '/library/developers/work'
  const login = info.action === 'login'
    ? <Button href={`${LOGIN_PATH}?callbackUrl=${encodeURIComponent(callbackUrl)}`} size="sm" icon="login">התחברות</Button>
    : null
  if (full) {
    return (
      <ErrorState
        title={info.title}
        description={info.description}
        icon={error?.offline ? ICONS[0] : ICONS[error?.status] || 'sync_problem'}
        action={login || undefined}
        onRetry={info.retryable ? onRetry : undefined}
        retrying={retrying}
        retryLabel="ניסיון חוזר"
      />
    )
  }
  return (
    <Notice
      tone="error"
      role="alert"
      title={info.title}
      action={login || (info.retryable && onRetry ? <Button variant="outlined" size="sm" icon="refresh" loading={retrying} onClick={onRetry}>ניסיון חוזר</Button> : null)}
    >
      {info.description}
    </Notice>
  )
}
