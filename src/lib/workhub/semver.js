/**
 * SemVer לצורכי לוח העבודה — טהור, בלי תלויות.
 *
 * - 1.9 < 1.10 (השוואה מספרית לכל רכיב, לא מחרוזתית).
 * - גרסה חסרה-רכיבים ("1.10", "2") = רכיבים חסרים 0 ("1.10.0", "2.0.0").
 * - תחילית v/V מותרת. מטא-דאטה של בנייה (+build) נתעלמת: 1.0.0+a == 1.0.0+b.
 * - pre-release (אחרי '-'): גרסה ללא pre-release גדולה מכל pre-release שלה (1.0.0 > 1.0.0-rc.1).
 *   סדר השלבים הידועים: dev < alpha < beta < pre/preview < rc. מזהה מספרי קטן ממזהה טקסטואלי (כמו ב-semver.org);
 *   מזהה טקסטואלי לא מוכר גדול מכל שלב ידוע ומושווה לקסיקלית. "rc1" ו-"rc.1" זהים: ['rc', 1].
 *   פחות מזהים = קטן, כשכל השאר שווה (rc < rc.1).
 */
const STAGE_RANK = Object.freeze({ dev: 0, snapshot: 0, nightly: 0, alpha: 1, a: 1, beta: 2, b: 2, preview: 3, pre: 3, rc: 4, cr: 4 })
const NUM_RE = /^\d{1,9}$/
const TAIL_RE = /^[0-9A-Za-z.-]{1,64}$/ // pre-release / build: תווים חוקיים בלבד

/**
 * @typedef {{ major: number, minor: number, patch: number, pre: Array<string|number> }} Semver
 */

/** מפרק את החלק שאחרי '-' למזהים: "rc.1" / "rc1" / "beta-2" → ['rc', 1] */
function parsePre(text) {
  const out = []
  for (const part of text.split(/[.-]/)) {
    for (const tok of part.match(/[A-Za-z]+|\d+/g) || []) out.push(/^\d+$/.test(tok) ? Number(tok) : tok.toLowerCase())
  }
  return out
}

/** @returns {Semver|null} null כשהמחרוזת אינה גרסה תקינה */
export function parseSemver(input) {
  if (typeof input !== 'string') return null
  let rest = input.trim()
  if (rest.length > 140) return null
  const plus = rest.indexOf('+')
  if (plus !== -1) {
    if (!TAIL_RE.test(rest.slice(plus + 1))) return null
    rest = rest.slice(0, plus)
  }
  let pre = []
  const dash = rest.indexOf('-')
  if (dash !== -1) {
    const preText = rest.slice(dash + 1)
    if (!TAIL_RE.test(preText)) return null
    pre = parsePre(preText)
    if (!pre.length) return null
    rest = rest.slice(0, dash)
  }
  const parts = rest.replace(/^[vV]/, '').split('.')
  if (parts.length > 3 || !parts.every((x) => NUM_RE.test(x))) return null
  return { major: Number(parts[0]), minor: Number(parts[1] ?? 0), patch: Number(parts[2] ?? 0), pre }
}

/** "1.10.0" או "1.10.0-rc.1" (בלי v ובלי מטא-דאטה) — המפתח הקנוני של גרסה */
export function formatSemver(v) {
  const base = `${v.major}.${v.minor}.${v.patch}`
  return v.pre?.length ? `${base}-${v.pre.join('.')}` : base
}

export const isPrerelease = (v) => Boolean(v?.pre?.length)

function tokenKey(t) {
  if (typeof t === 'number') return [0, t]
  return Object.hasOwn(STAGE_RANK, t) ? [1, STAGE_RANK[t]] : [2, t]
}

function comparePreToken(a, b) {
  const [ta, va] = tokenKey(a)
  const [tb, vb] = tokenKey(b)
  if (ta !== tb) return ta < tb ? -1 : 1
  if (va === vb) return 0
  return va < vb ? -1 : 1
}

/** השוואה של שני Semver מפורקים: <0, 0, >0 */
export function compareParsed(a, b) {
  for (const k of ['major', 'minor', 'patch']) {
    if (a[k] !== b[k]) return a[k] < b[k] ? -1 : 1
  }
  const pa = a.pre || []
  const pb = b.pre || []
  if (!pa.length && !pb.length) return 0
  if (!pa.length) return 1
  if (!pb.length) return -1
  for (let i = 0; i < Math.min(pa.length, pb.length); i += 1) {
    const c = comparePreToken(pa[i], pb[i])
    if (c) return c
  }
  return pa.length === pb.length ? 0 : pa.length < pb.length ? -1 : 1
}

/**
 * מחרוזות או Semver מפורקים. גרסה לא תקינה — אחרי כל גרסה תקינה (ושווה לעצמה).
 */
export function compareSemver(a, b) {
  const pa = typeof a === 'string' ? parseSemver(a) : a
  const pb = typeof b === 'string' ? parseSemver(b) : b
  if (!pa && !pb) return 0
  if (!pa) return 1
  if (!pb) return -1
  return compareParsed(pa, pb)
}
