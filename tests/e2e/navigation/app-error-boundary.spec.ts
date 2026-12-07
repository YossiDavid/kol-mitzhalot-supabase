/**
 * Callers: Playwright `chromium` project; הבדיקה אינה פותחת דפדפן.
 * app/app/error.tsx הוא גבול שגיאות של זמן ריצה, ואין דרך בטוחה לגרום לדף
 * אמיתי לזרוק שגיאה בבדיקה. לכן הרכיב מרונדר ישירות: מוודאים שהוא מציג הודעה
 * ידידותית, כפתור "נסו שוב" וקישור לעמוד הראשי. הלחיצה על retry והרישום
 * בקונסול אינם נבדקים כאן (דורשים DOM).
 */
import { expect, test } from "@playwright/test";

import {
  renderToHtml,
  installReactJsxRuntime,
} from "../helpers/render-component";
// ייבוא סטטי ולא import() בתוך הבדיקה: Playwright ממפה את "@/" רק בקבצים
// שנטענים בזמן איסוף הבדיקות, ורכיב שנטען בזמן ריצה נפל ב-
// Cannot find module '@/components/ui/button'
import AppError from "../../../app/app/error";

test.describe("גבול השגיאות של האפליקציה", () => {
  test("מציג הודעה בעברית, 'נסו שוב' וקישור חזרה לעמוד הראשי", async () => {
    // Arrange
    installReactJsxRuntime();
    const error = Object.assign(new Error("boom"), { digest: "abc123" });

    // Act
    const html = renderToHtml(AppError, { error, retry: () => {} });

    // Assert
    expect(html).toContain("משהו השתבש");
    expect(html).toContain("נסו שוב");
    expect(html).toContain('href="/app"');
    expect(html).toContain("חזרה לעמוד הראשי");
    expect(html).not.toContain("boom");
  });
});
