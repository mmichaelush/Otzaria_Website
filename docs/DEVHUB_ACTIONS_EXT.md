# הרחבת פעולות אזור המפתחים (המשך של #330)

כבוי כברירת מחדל, dry-run כברירת מחדל, ההרשאה נבדקת בשרת מול GitHub בכל בקשה, ו-GitHub נשאר מקור האמת. אין מסד משימות מקביל: הטבלאות
היחידות שנוספו הן טבלאות בקרה קטנות (תפיסות ויומן משבצות) באותה שיטה כמו טבלת ה-idempotency של #330.

קוד: `src/lib/devhubActions/` — `definitionsExt.js` (הגדרות טהורות), `operations.js` (העברה/שכפול/פיצול), `claims.js`, `opsLedger.js`,
`availability.js`, `githubExt.js` (קריאות), `registry.js` (איחוד עם #330). בדיקות: `handlerExt.test.mjs`, `availability.test.mjs`, `operations.test.mjs`, `extOps.int.test.mjs` (Mongo).

## הפעולות ומקור ה-API (אומת מול הסכמה החיה, קריאה בלבד, 29.11.2026)

| פעולה | מנגנון ב-GitHub | הרשאה מינימלית (לפי תיעוד התפקידים) |
|---|---|---|
| שיוך למפתח / שיוך עצמי | REST `POST /issues/{n}/assignees` | triage |
| שחרור משימה | REST `DELETE /issues/{n}/assignees` (+ שחרור תפיסה) | read לעצמך; triage לאחר |
| תוויות (issue / PR) | REST labels | triage |
| סוג issue | GraphQL `updateIssueIssueType` (סוגים: Task, Bug, Feature) | write (התיעוד לא מציין; מחמירים) |
| עדיפות | GraphQL `setIssueFieldValue` (שדה Priority) | triage |
| Effort | GraphQL `setIssueFieldValue` — השדה קיים: `IFSS_kgDOAj0-KQ`, **שלושה ערכים: High / Medium / Low** (לא S/M/L/XL כבחוזה ה-WorkItem) | triage |
| Status / תחום | `updateProjectV2ItemFieldValue` (#330) | triage |
| milestone (גרסת יעד) | REST `PATCH /issues/{n}` `{milestone}` | triage |
| הוספה ללוח | `addProjectV2ItemById` | triage |
| קישור PR ל-issue | GraphQL `addCloseIssueReferences` / `removeCloseIssueReferences` — קישור **סוגר**: מיזוג ה-PR לענף ברירת המחדל סוגר את ה-issue; ניתוק רק של קישורים ידניים | write (בשני המאגרים) |
| הורה / תת-issue | GraphQL `addSubIssue` (`replaceParent`) / `removeSubIssue` | write (בשני המאגרים) |
| בקשת סקירה | GraphQL `requestReviewsByLogin` | triage |
| טיוטה / מוכן לסקירה | GraphQL `convertPullRequestToDraft` / `markPullRequestReadyForReview` | write, או כותב ה-PR |
| תפיסה / אישור / העברת תפיסה | טבלת בקרה באתר (ראו למטה) | read / triage / התופס או triage |

**אין פעולת מיזוג ואין פעולת סגירה בחבילה** (בדיקה סורקת את כל התוכניות והקוד אחרי `mergePullRequest`, `closeIssue` ועוד).

מקורות: סכמת GraphQL של GitHub (introspection על `Mutation` ועל שדות הקלט), טבלת התפקידים
(docs.github.com/en/organizations/managing-user-access-to-your-organizations-repositories/managing-repository-roles/repository-roles-for-an-organization),
REST sub-issues (docs.github.com/en/rest/issues/sub-issues).

## תפיסה (claim) למי שאין לו הרשאת שיוך

ל-GitHub אין "claim" מקורי: שיוך דורש Triage, ו-`/claim` ב-workflow אינו אטומי ואינו מכיר את הרשאות האתר. לכן:
- התפיסה היא רשומה בטבלת `devhub_work_claims`, מסמך אחד לכל פריט (`_id` = ה-node id של ה-issue — יציב גם בהעברה). GitHub אינו משתנה.
- "מאושרת": רק מי שעבר את שערי #330 (תפקיד, חשבון מקושר, גישת קריאה) תופס; רק issue פתוח, בלי assignee אחר ובלי תפיסה אחרת; מכסה של 3 תפיסות פעילות למשתמש.
- אטומיות: `insertOne` על `_id` ייחודי, או עדכון מותנה `{by:null}`. שני תופסים בו-זמנית — בדיוק אחד זוכה, השני מקבל הודעה בעברית עם שם התופס.
- שחרור/העברה הם עדכון מותנה ב-`by` הצפוי. מתחזק (Triage) יכול לשחרר, להעביר, או לאשר (`approve-claim`: שיוך ממשי ב-GitHub ורק אחריו שחרור הרשומה).
- ל-WorkItem: `claimView(item, claim)` מחזירה `{by, at, source:'claim'|'assignee'}`.
- `availableActions(item, viewerContext)` (טהורה, `availability.js`) מציגה לפי ההרשאה האמיתית; השרת בודק שוב.

## שלוש פעולות נפרדות בין מאגרים

1. **העברה (`transfer-issue`)** — `transferIssue` הילידי, תמיד עם `createLabelsIfMissing:false`. דורשת write בשני המאגרים (התיעוד: "at least moderate access").
   נדחים בעברית וללא כתיבה: ליעד Issues כבויים (לא מופעל אוטומטית), יעד בארכיון, פרטי→ציבורי (התיעוד: "A private repository issue cannot be transferred to a public repository").
   תצוגה מקדימה: תוויות נשמרות רק אם ביעד תווית באותו שם; milestone רק אם ביעד milestone באותו שם **ובאותו תאריך יעד**; תגובות ו-assignees נשמרים
   (מקור: docs.github.com/en/issues/tracking-your-work-with-issues/administering-issues/transferring-an-issue-to-another-repository). Issue Type והשייכות ללוח אינם מתועדים — נבדקים אחרי ההעברה.
   אחרי ההעברה: `relocateIssue` של #322 מעדכן את קישור הדיווח (לפי ה-node id, המיקום הקודם ב-`locationHistory`); אם ה-issue יצא מלוח העבודה — מוחזר עם Status והתחום.
   כשל בצעדים שאחרי ההעברה אינו מבטל אותה: חוזר כ-`warnings`. דיווח מהתוכנה חסום כמו ב-#330 עד `DEVELOPER_HUB_TRANSFER_FIX_DEPLOYED`.
2. **שכפול (`clone-issue`)** — issue חדש ביעד עם כותרת קישור מפורשת למקור (קבועה, לא ניתנת להסרה בעריכה; יוצרת גם הפניה חוזרת ב-GitHub). המקור נשאר פתוח.
   לא מועתקים: תגובות, גדרות קוד / `<details>` / הערות HTML, פרטים אישיים, תוויות מקור-דיווח, ובדיווח מהתוכנה — הגוף כולו. קישור הדיווח לא משוכפל. הטיוטה (כותרת וגוף) ניתנת לעריכה בתצוגה המקדימה. פרטי→ציבורי נדחה.
3. **פיצול (`split-issue`, ו-`create-subtask` למשימה אחת)** — עד 5 תת-משימות במאגרים שונים, כל אחת Sub-issue ילידי. Sub-issues בין מאגרים נתמכים כשהבעלים זהה
   (REST: "The sub-issue must belong to the same repository owner as the parent issue") — כל מאגרי הארגון. אם GitHub דוחה בכל זאת: ירידה מתועדת לרשימת מעקב ידני
   בבלוק מנוהל (`<!-- devhub-split:start -->`) בגוף ההורה, ו-"Tracked by" בגוף התת-משימה. ההורה לעולם לא נסגר מכאן; `parentCloseReadiness` מראה מתי כל תתי-ה-issues הושלמו.

### כשל חלקי והתאוששות בלי כפילויות

יומן משבצות (`devhub_action_ops`): משבצת לכל issue חדש, מפתח = hash של {פעולה, node id של המקור, מאגר יעד, כותרת}. נרשמת `started` לפני היצירה ו-`created` אחריה.
ניסיון חוזר (גם במפתח בקשה חדש) מדלג על מה שנוצר. משבצת `started` שנקטעה: מחפשים בגוף 50 ה-issues האחרונים ביעד את הסימון `<!-- devhub-op:ID -->` (רשימה ישירה של GitHub, לא אינדקס החיפוש);
נמצא — מאמצים; לא נמצא והרשימה מכסה את התקופה — לא נוצר, יוצרים; לא מכוסה / כמה התאמות — עוצרים בלי ליצור. בתוך דקה מהניסיון הקודם לא משחררים את המשבצת (ייתכן שעוד באוויר).
דחייה סופית של GitHub (4xx) משחררת את המשבצת מיד.

## מתגים

`DEVELOPER_HUB_ACTION_<ID>` לכל פעולה, כמו ב-#330 (ראו `.env.example`). הטבלאות נוצרות בשימוש ראשון (אין migration).
