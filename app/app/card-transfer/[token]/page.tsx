import { Suspense } from "react";
import { unstable_noStore as noStore } from "next/cache";
import type { Metadata } from "next";

import { Box, Page, PageHeader } from "@/components/layout";
import { Skeleton } from "@/components/ui/skeleton";
import { AcceptTransferForm } from "@/features/card-transfers/components/accept-transfer-form";
import {
  isInviteExpired,
  loadTransferByToken,
  loadUserSummary,
} from "@/features/card-transfers/lib/card-transfer-server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getUser } from "@/lib/user";

export const metadata: Metadata = { title: "קבלת ניהול כרטיס" };

const TITLE = "קבלת ניהול כרטיס";

type Params = Promise<{ token: string }>;

function Notice({ text }: { text: string }) {
  return (
    <Page>
      <PageHeader title={TITLE} />
      <Box>
        <p data-testid="card-transfer-notice">{text}</p>
      </Box>
    </Page>
  );
}

/**
 * דף הקישור שמנהל הכרטיס שולח. ה-layout של /app כבר דורש התחברות, ולכן מי
 * שפותח את הקישור בלי חשבון נשלח להירשם ולהתחבר, וחוזר לכאן.
 */
async function AcceptTransferContent({ params }: { params: Params }) {
  noStore();
  const { token } = await params;
  const user = await getUser();
  if (!user || token.length < 20 || token.length > 200) {
    return <Notice text="הקישור אינו תקין." />;
  }

  const admin = createAdminClient();
  const transfer = await loadTransferByToken(admin, token);
  if (!transfer || transfer.kind !== "invite") {
    return <Notice text="הקישור אינו תקין. אפשר לבקש ממנהל הכרטיס קישור חדש." />;
  }
  if (transfer.status === "awaiting_admin" && transfer.to_user_id === user.id) {
    return (
      <Notice text="כבר אישרת את קבלת הניהול. ההעברה ממתינה לאישור הנהלת המערכת." />
    );
  }
  if (transfer.status !== "awaiting_recipient") {
    return (
      <Notice text="הקישור כבר נוצל או בוטל. אפשר לבקש ממנהל הכרטיס קישור חדש." />
    );
  }
  if (isInviteExpired(transfer)) {
    return <Notice text="תוקף הקישור פג. אפשר לבקש ממנהל הכרטיס קישור חדש." />;
  }
  if (transfer.from_user_id === user.id) {
    return (
      <Notice text="זה הקישור שיצרת להעברת הניהול. שלחו אותו למי שאמור לנהל את הכרטיס, והוא יאשר מהחשבון שלו." />
    );
  }

  const [{ data: student }, owner] = await Promise.all([
    admin
      .from("students")
      .select("first_name, last_name")
      .eq("id", transfer.student_id ?? "")
      .is("deleted_at", null)
      .maybeSingle(),
    loadUserSummary(admin, transfer.from_user_id),
  ]);
  if (!student) {
    return <Notice text="הכרטיס לא נמצא." />;
  }
  const studentName = `${student.first_name} ${student.last_name}`;

  return (
    <Page>
      <PageHeader
        title={TITLE}
        description={`${owner?.name ?? "מנהל הכרטיס"} מבקש/ת להעביר אליך את ניהול הכרטיס של ${studentName}.`}
      />
      <Box className="space-y-4">
        <p className="text-body-sm text-muted-foreground">
          אחרי אישור הנהלת המערכת הכרטיס יופיע בחשבון שלך, ותוכלו לערוך אותו,
          לקבל הצעות ולנהל אותו. המנהל הקודם לא יראה אותו יותר.
        </p>
        <AcceptTransferForm token={token} studentName={studentName} />
      </Box>
    </Page>
  );
}

export default function AcceptCardTransferPage({ params }: { params: Params }) {
  return (
    <Suspense
      fallback={
        <Page>
          <PageHeader title={TITLE} />
          <Box>
            <Skeleton className="h-40 w-full" />
          </Box>
        </Page>
      }
    >
      <AcceptTransferContent params={params} />
    </Suspense>
  );
}
