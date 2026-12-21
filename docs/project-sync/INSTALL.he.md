# חבילת התקנה: GitHub App "Otzaria Project Sync"

מסמך לבעלים (owner) של הארגון. **שום דבר כאן לא בוצע:** לא נוצרה אפליקציה, לא הותקנה, וה-routes באתר (נכתבו) כבויים כברירת מחדל. הקוד נמצא ב-`src/lib/ingest` (ראו README שם). כל כתיבה כבויה כברירת מחדל (dry-run).

## מה האפליקציה עושה ומה לא

- קוראת איסויים ו-PRs של מאגרי הארגון, ומוסיפה אותם לשני ה-Projects הפרטיים (איסויים / PRs) עם ערכי השדות (סטטוס, מקור, CI, סקירה, התנגשויות, ממתין).
- **כותבת רק ל-Projects.** אין לה הרשאת כתיבה לאיסויים, ל-PRs, לתוכן, להגדרות או לחברי הארגון. היא לא מוסיפה תוויות, תגובות, ולא סוגרת דבר.
- GitHub נשאר מקור האמת. הפסקת האפליקציה לא מוחקת ולא משנה שום איסו או PR; הלוחות נשארים כפי שהם.
- לא משתמשים בטוקן Owner גורף כפתרון קבוע. ה-dry-run הידני (`scripts/ingest-dry-run.mjs`) קורא עם `gh` של המפעיל, בקריאה בלבד, ורק לבדיקה.

## הרשאות (מפוצלות לפי תפקיד)

| הרשאה | רמה בבדיקה (dry-run) | רמה בהפעלה (live) | למה |
|---|---|---|---|
| Repository: Metadata | read | read | רשימת מאגרים, שם, ארכוב, נראות (חובה בכל App) |
| Repository: Issues | read | read | קריאת איסויים |
| Repository: Pull requests | read | read | קריאת PRs, סקירות, מבקשי סקירה, mergeable |
| Repository: Checks | read | read | מצב CI |
| Repository: Actions | read | read | `workflow_run`, כולל PRs שממתינים לאישור הרצה |
| Repository: Commit statuses | read | read | סטטוסים בתוך `statusCheckRollup` |
| **Organization: Projects** | **read** | **write** | **ההרשאה היחידה לכתיבה**: הוספת פריטים וכתיבת שדות |

כל הרשאה אחרת (Issues write, Pull requests write, Contents, Administration, Members, Secrets, Workflows) **אסורה**; `validateAppPermissions` ב-`permissions.js` נכשל אם מוצהרת הרשאה נוספת או גבוהה יותר.
אם בעתיד תידרש כתיבה לאיסויים עבור אוטומציות אחרות (תוויות, תגובות): זו **אפליקציה נפרדת** עם אישור נפרד, לא הרחבה של זו.

אירועים (webhook): `issues`, `pull_request`, `pull_request_review`, `repository`, `check_suite`, `workflow_run`, `projects_v2_item`. `installation_repositories` מגיע לכל אפליקציה אוטומטית.

## שלבי ההתקנה (כל שלב באישור owner)

1. **יצירת האפליקציה בשלב בדיקה** (Projects: read, webhook כבוי):
   `node scripts/ingest-app-manifest.mjs --webhook-url=https://<האתר>/api/ingest/webhook --redirect-url=https://<האתר>/api/ingest/app-created --stage=dry-run`
   מדפיס את ה-JSON להגשה ל-GitHub (Settings ← Developer settings ← GitHub Apps ← New, או manifest flow). האפליקציה פרטית (`public: false`).
2. **סוד ה-webhook:** ליצור ערך אקראי (`openssl rand -hex 32`), להדביק בשדה Webhook secret של האפליקציה, ולשמור בשרת כ-`OTZ_INGEST_WEBHOOK_SECRET` (secret manager או קובץ env מחוץ לריפו). **לא בריפו, לא ביומן, לא בצילום מסך.** הקוד דוחה סוד קצר מ-16 תווים וסוד חסר (נכשל סגור).
3. **מפתח פרטי:** להפיק Private key (PEM) מעמוד האפליקציה, לשמור בשרת כ-`OTZ_INGEST_APP_PRIVATE_KEY` ובנוסף `OTZ_INGEST_APP_ID`, `OTZ_INGEST_INSTALLATION_ID`. הקוד (`appAuth.js`) יוצר JWT ל-9 דקות וטוקן התקנה לשעה, בזיכרון בלבד.
4. **התקנה על המאגרים המורשים:**
   - פיילוט: **Only select repositories**: `otzaria`, `otzaria-library`, `Otzaria_Website`, `OtzariaLinker`.
   - אחרי שבוע dry-run נקי: **All repositories**, כדי שמאגר חדש יתגלה (`repository.created` / `installation_repositories`). ההכללה בפועל נקבעת בנפרד במדיניות המאגרים (`OTZ_INGEST_REPO_POLICY`, `OTZ_INGEST_REPOS_ALLOW/DENY`), ולכן "All" אינו אומר "הכל נקלט".
5. **חיבור באתר:** הקוד כבר ב-PR #393 וכבוי עד `OTZ_INGEST_ROUTE_ENABLED=true`: `POST /api/ingest/webhook` (כתובת ה-webhook של ה-App), ו-`/api/cron/ingest-sync?task=tick|incremental|hourly|nightly` לקרון חיצוני עם `CRON_SECRET` (tick כל דקה, incremental כל 15 דקות, hourly כל שעה, nightly פעם ביום). בקרה: `/api/ingest/control` (מנהל). פירוט: README של `src/lib/ingest`.
6. **שבוע dry-run:** `OTZ_INGEST_ENABLED` לא מוגדר או `OTZ_INGEST_DRY_RUN` אינו `false`. ביומן ה-audit מופיע `would_write`. לבדוק יומית: `service.health()` (התראות, תור, כשלי סריקה) ו-`service.coverage()` (פער 0 בכל מאגר שנסרק).
7. **הפעלה מדורגת:** להעלות את Projects ל-write (Settings ← Permissions: האפליקציה מבקשת אישור מחדש), להפעיל את ה-webhook (Active), ולהגדיר `OTZ_INGEST_ENABLED=true` וגם `OTZ_INGEST_DRY_RUN=false`, קודם עם `OTZ_INGEST_REPOS_ALLOW` של 6 מאגרים, אחר כך 14, אחר כך כולם. לפני כן: גיבוי חי של הלוחות וה-M-steps של 50 §11.

## החלפת סוד (rotation)

1. ליצור סוד חדש. 2. בשרת: `OTZ_INGEST_WEBHOOK_SECRET` מקבל את שני הסודות (החדש ראשון, הישן שני; המקלט מקבל חתימה מכל אחד). 3. לעדכן ב-GitHub. 4. אחרי שעה (כל המסירות החדשות חתומות בסוד החדש): להסיר את הישן. בחשש לחשיפה: להחליף מיד, ולעבור על `audit` (`rejected_signature` חריג).

## הגנות המקלט

חתימה `X-Hub-Signature-256` (HMAC-SHA256, השוואה בזמן קבוע, נכשל סגור) ← גודל מרבי (2MB) ← מזהה מסירה `X-GitHub-Delivery` (כפילות = 200 בלי עיבוד) ← אותו מזהה עם גוף אחר = 409 (replay/חבלה) ← תיבת נכנסים באחסון, ועיבוד אסינכרוני. GitHub אינו שולח חותמת זמן, ולכן הגנת ה-replay היא מזהה המסירה (נשמר 7 ימים) והחלת אירוע ישן שלא מחזירה מצב אחורה (`updated_at`). ה-payload לא נרשם, רק מזהים.

## מתג כיבוי (ארבע שכבות, מהמהירה לגמורה)

| שכבה | איך | השפעה | חזרה |
|---|---|---|---|
| 1. דגל kill באחסון | `service.setKill(true)` | המקלט עונה 202 `disabled`, העיבוד והכתיבה נעצרים, בלי פריסה | `setKill(false)` |
| 2. משתנה סביבה | `OTZ_INGEST_DISABLE=all` (או `issues,pull_request.closed`) | כנ"ל, אחרי אתחול התהליך | להסיר ולאתחל |
| 3. השעיית האפליקציה | GitHub: Organization settings ← Installed GitHub Apps ← Suspend | GitHub מפסיק לשלוח אירועים והטוקנים נפסלים | Unsuspend |
| 4. ביטול | Uninstall, מחיקת ה-Private key, ביטול הסוד | האפליקציה ללא גישה לחלוטין | התקנה מחדש (פריטי הלוח נשארים) |

בנוסף: מפסק מעגל אוטומטי (10 כשלונות רצופים, או 429/secondary limit = 15 דקות), ותקרות קשיחות של 500 כתיבות בשעה ו-80 בדקה.

## ביטול הרשאה (revoke) ושחזור

- להסיר מאגר מההתקנה: האירוע `installation_repositories.removed` מסמן את המאגר `inaccessible`; פריטיו נשארים בלוח, ללא קליטה חדשה.
- להחזיר את Projects ל-read: הכתיבה נכשלת כ-`FORBIDDEN` (שגיאה קבועה), הפעולות עוברות לתור המתים, ואין לולאת ניסיונות.
- שחזור לוחות: `implementation/project/project-restore.mjs` והגיבוי החי של M0.

## תקלות נפוצות

| סימן | סיבה | טיפול |
|---|---|---|
| `repo_scan_failing` ב-health | סריקת מאגר נכשלת 3 פעמים | הסיבה ב-`scanFailures[].error`; הניסיון הבא אוטומטי (backoff עד 6 שעות). `FORBIDDEN` = המאגר לא מותקן |
| `registry_problems` ב-drain | שדה או אפשרות חסרים בלוח | להשלים לפי `project-config.*.json` (למשל האפשרות "לא ידוע" בשדה מקור); אין כתיבה עד שהבעיה נפתרת |
| `items_vanished` | מאגר נמחק או הועבר החוצה | בדיקה ידנית לפני כל פעולה |
| `mergeabilityPending` | GitHub עוד מחשב mergeable | נפתר ברענון השעתי |
