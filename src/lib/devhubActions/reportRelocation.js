/**
 * עדכון קישור הדיווח באתר אחרי העברת issue (transfer-issue): משתמש ב-relocateIssue של #322 — המזהה היציב של דיווח הוא
 * reportId, המיקום ב-GitHub הוא שדה שמתעדכן, והמיקום הקודם נשמר ב-locationHistory (לפי ה-node id). אידמפוטנטי.
 */
import { relocateIssue } from '../app-reports/transfer.js'

export function createReportRelocator({ connect, relocate = relocateIssue }) {
  return {
    async relocate({ from, to, source, deliveryId }) {
      await connect()
      return relocate(from, to, { source, deliveryId })
    },
  }
}
