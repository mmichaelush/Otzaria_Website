/**
 * אימות חתימת webhook של GitHub (X-Hub-Signature-256 = "sha256=" + HMAC-SHA256 של גוף הבקשה הגולמי), השוואה בזמן קבוע.
 * נכשל סגור: סוד ריק, כותרת חסרה או בפורמט אחר (כולל sha1 בלבד) = דחייה. אף פעם לא "מדלגים על אימות".
 */
import crypto from 'node:crypto'

const HEADER = /^sha256=([0-9a-f]{64})$/

export function computeSignature(secret, rawBody) {
  return `sha256=${crypto.createHmac('sha256', secret).update(rawBody).digest('hex')}`
}

/** @returns {{ok:boolean, reason?:string}} */
export function verifySignature(secret, rawBody, header) {
  if (typeof secret !== 'string' || secret.length < 16) return { ok: false, reason: 'secret_not_configured' }
  if (typeof header !== 'string') return { ok: false, reason: 'missing_signature' }
  const m = HEADER.exec(header.trim().toLowerCase())
  if (!m) return { ok: false, reason: 'bad_signature_format' }
  const expected = crypto.createHmac('sha256', secret).update(rawBody).digest()
  const got = Buffer.from(m[1], 'hex')
  return crypto.timingSafeEqual(expected, got) ? { ok: true } : { ok: false, reason: 'signature_mismatch' }
}

/** גיבוב הגוף (לזיהוי מסירה חוזרת עם אותו מזהה אך גוף שונה). */
export const bodyHash = (rawBody) => crypto.createHash('sha256').update(rawBody).digest('hex')
