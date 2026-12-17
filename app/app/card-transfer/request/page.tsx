import type { Metadata } from "next";

import { Box, Page, PageHeader } from "@/components/layout";
import { TransferRequestForm } from "@/features/card-transfers/components/transfer-request-form";

export const metadata: Metadata = { title: "בקשת העברת ניהול כרטיס" };

export default function CardTransferRequestPage() {
  return (
    <Page>
      <PageHeader
        title="בקשת העברת ניהול כרטיס"
        description="למשל כשמיועד/ת נרשם/ה בעצמו/ה והורה רוצה לנהל את הכרטיס, או כשהניהול עובר מהורה אחד לשני."
      />
      <Box className="space-y-4">
        <p className="text-body-sm text-muted-foreground">
          אם יש לכם קשר עם מנהל הכרטיס הנוכחי, הדרך המהירה היא לבקש ממנו לשלוח
          לכם קישור העברה מתוך הכרטיס. אחרת מלאו את הפרטים כאן: ההנהלה תאתר את
          הכרטיס, מנהל הכרטיס הנוכחי יאשר, ורק אז הכרטיס יעבור אליכם.
        </p>
        <TransferRequestForm />
      </Box>
    </Page>
  );
}
