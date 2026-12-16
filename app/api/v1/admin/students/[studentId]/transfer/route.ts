import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";

import { adminDirectTransferSchema } from "@/features/card-transfers/lib/card-transfer-model";
import {
  CARD_TRANSFER_COLUMNS,
  executeCardTransfer,
  relationColumns,
  type CardTransferRow,
} from "@/features/card-transfers/lib/card-transfer-server";
import { createAdminClient } from "@/lib/supabase/admin";
import { describeSupabaseError } from "@/lib/supabase/describe-error";
import { createClient } from "@/lib/supabase/server";
import { hasRole } from "@/lib/user";

/**
 * העברה ישירה ע"י מנהל מערכת: למקרים שהמנהל הנוכחי לא זמין או שיש מחלוקת.
 * הסכמת הצדדים נבדקת מחוץ למערכת. המקבל מזוהה לפי אימייל החשבון שלו.
 */
export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ studentId: string }> },
) {
  const { studentId } = await params;
  if (!z.uuid().safeParse(studentId).success) {
    return NextResponse.json({ error: "מזהה כרטיס לא תקין" }, { status: 400 });
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!hasRole(user, "admin")) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }
  const parsed = adminDirectTransferSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error:
          parsed.error.issues[0]?.message ?? "חלק מהפרטים חסרים או לא תקינים",
      },
      { status: 400 },
    );
  }
  const { recipientEmail, relation, note } = parsed.data;

  const admin = createAdminClient();
  const [{ data: student, error: studentError }, { data: profile, error: profileError }] =
    await Promise.all([
      admin
        .from("students")
        .select("id, user_id")
        .eq("id", studentId)
        .is("deleted_at", null)
        .maybeSingle(),
      admin
        .from("user_profiles")
        .select("id")
        .eq("email", recipientEmail)
        .maybeSingle(),
    ]);
  if (studentError || profileError) {
    console.error(
      "[admin/students/transfer] read",
      describeSupabaseError((studentError ?? profileError)!),
    );
    return NextResponse.json({ error: "שגיאת מסד" }, { status: 500 });
  }
  if (!student) {
    return NextResponse.json({ error: "הכרטיס לא נמצא" }, { status: 404 });
  }
  if (!profile) {
    return NextResponse.json(
      { error: "לא נמצא חשבון עם האימייל הזה. המקבל צריך להירשם קודם." },
      { status: 404 },
    );
  }
  if (profile.id === student.user_id) {
    return NextResponse.json(
      { error: "החשבון הזה כבר מנהל את הכרטיס" },
      { status: 409 },
    );
  }

  const now = new Date().toISOString();
  // העברות פתוחות קודמות מתבטלות; ההעברה הישירה גוברת עליהן
  const { error: cancelError } = await admin
    .from("card_transfers")
    .update({ status: "cancelled", updated_at: now })
    .eq("student_id", student.id)
    .in("status", ["awaiting_recipient", "awaiting_owner", "awaiting_admin"]);
  if (cancelError) {
    console.error(
      "[admin/students/transfer] cancel open",
      describeSupabaseError(cancelError),
    );
    return NextResponse.json({ error: "שגיאת מסד" }, { status: 500 });
  }

  const { data: inserted, error: insertError } = await admin
    .from("card_transfers")
    .insert({
      kind: "admin",
      status: "awaiting_admin",
      student_id: student.id,
      from_user_id: student.user_id,
      to_user_id: profile.id,
      created_by: user.id,
      note: note || null,
      ...relationColumns(relation),
    })
    .select(CARD_TRANSFER_COLUMNS)
    .single();
  if (insertError || !inserted) {
    console.error(
      "[admin/students/transfer] insert",
      insertError ? describeSupabaseError(insertError) : "no row",
    );
    return NextResponse.json({ error: "ההעברה נכשלה" }, { status: 500 });
  }

  const result = await executeCardTransfer(
    admin,
    inserted as CardTransferRow,
    { actorId: user.id, adminId: user.id },
  );
  if (!result.ok) {
    await admin
      .from("card_transfers")
      .update({ status: "cancelled", updated_at: new Date().toISOString() })
      .eq("id", (inserted as CardTransferRow).id)
      .eq("status", "awaiting_admin");
    return NextResponse.json({ error: result.error }, { status: 409 });
  }
  return NextResponse.json({ ok: true });
}
