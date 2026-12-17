import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";

import {
  adminDecisionSchema,
  isOpenTransferStatus,
  parseCardReference,
} from "@/features/card-transfers/lib/card-transfer-model";
import {
  CARD_TRANSFER_COLUMNS,
  executeCardTransfer,
  loadOpenTransferForStudent,
  notifyCardTransfer,
  type CardTransferRow,
} from "@/features/card-transfers/lib/card-transfer-server";
import { createAdminClient } from "@/lib/supabase/admin";
import { describeSupabaseError } from "@/lib/supabase/describe-error";
import { createClient } from "@/lib/supabase/server";
import { hasRole } from "@/lib/user";

/**
 * הכרעת ההנהלה על העברת ניהול:
 *   approve - הזמנה שהמקבל אישר: ההעברה מתבצעת מיד.
 *   match   - בקשה: ההנהלה איתרה את הכרטיס ומאשרת. עובר לאישור המנהל הנוכחי,
 *             וההעברה מתבצעת כשהוא מאשר.
 *   reject  - דחייה של העברה פתוחה, בכל שלב.
 */
export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ transferId: string }> },
) {
  const { transferId } = await params;
  if (!z.uuid().safeParse(transferId).success) {
    return NextResponse.json({ error: "מזהה לא תקין" }, { status: 400 });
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
  const parsed = adminDecisionSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid body" }, { status: 400 });
  }
  const decision = parsed.data;

  const admin = createAdminClient();
  const { data, error } = await admin
    .from("card_transfers")
    .select(CARD_TRANSFER_COLUMNS)
    .eq("id", transferId)
    .maybeSingle();
  if (error) {
    console.error(
      "[admin/card-transfers] read",
      transferId,
      describeSupabaseError(error),
    );
    return NextResponse.json({ error: "שגיאת מסד" }, { status: 500 });
  }
  const transfer = data as CardTransferRow | null;
  if (!transfer || !isOpenTransferStatus(transfer.status)) {
    return NextResponse.json(
      { error: "הבקשה לא נמצאה או שכבר טופלה" },
      { status: 404 },
    );
  }

  const now = new Date().toISOString();

  if (decision.action === "reject") {
    const { error: updateError } = await admin
      .from("card_transfers")
      .update({
        status: "rejected",
        rejection_reason: decision.reason || null,
        admin_decided_at: now,
        admin_decided_by: user.id,
        updated_at: now,
      })
      .eq("id", transfer.id)
      .eq("status", transfer.status);
    if (updateError) {
      console.error(
        "[admin/card-transfers] reject",
        describeSupabaseError(updateError),
      );
      return NextResponse.json({ error: "העדכון נכשל" }, { status: 500 });
    }
    await notifyCardTransfer(admin, transfer.id);
    return NextResponse.json({ ok: true, status: "rejected" });
  }

  if (decision.action === "approve") {
    if (transfer.status !== "awaiting_admin") {
      return NextResponse.json(
        { error: "אפשר לאשר רק העברה שהמקבל כבר אישר" },
        { status: 409 },
      );
    }
    const result = await executeCardTransfer(admin, transfer, {
      actorId: user.id,
      adminId: user.id,
    });
    if (!result.ok) {
      return NextResponse.json({ error: result.error }, { status: 409 });
    }
    return NextResponse.json({ ok: true, status: "completed" });
  }

  // match
  if (transfer.status !== "awaiting_admin_match") {
    return NextResponse.json(
      { error: "הכרטיס של הבקשה הזו כבר אותר" },
      { status: 409 },
    );
  }
  const studentId = parseCardReference(decision.card);
  if (!studentId) {
    return NextResponse.json(
      { error: "יש להדביק קישור לכרטיס או את המזהה שלו" },
      { status: 400 },
    );
  }
  const { data: student, error: studentError } = await admin
    .from("students")
    .select("id, user_id")
    .eq("id", studentId)
    .is("deleted_at", null)
    .maybeSingle();
  if (studentError) {
    console.error(
      "[admin/card-transfers] read student",
      describeSupabaseError(studentError),
    );
    return NextResponse.json({ error: "שגיאת מסד" }, { status: 500 });
  }
  if (!student) {
    return NextResponse.json({ error: "הכרטיס לא נמצא" }, { status: 404 });
  }
  if (student.user_id === transfer.to_user_id) {
    return NextResponse.json(
      { error: "המבקש כבר מנהל את הכרטיס הזה" },
      { status: 409 },
    );
  }
  if (await loadOpenTransferForStudent(admin, student.id)) {
    return NextResponse.json(
      { error: "לכרטיס הזה כבר יש העברה פתוחה" },
      { status: 409 },
    );
  }

  const { error: matchError } = await admin
    .from("card_transfers")
    .update({
      status: "awaiting_owner",
      student_id: student.id,
      from_user_id: student.user_id,
      admin_decided_at: now,
      admin_decided_by: user.id,
      updated_at: now,
    })
    .eq("id", transfer.id)
    .eq("status", "awaiting_admin_match");
  if (matchError) {
    console.error(
      "[admin/card-transfers] match",
      describeSupabaseError(matchError),
    );
    const status = matchError.code === "23505" ? 409 : 500;
    return NextResponse.json(
      {
        error:
          status === 409 ? "לכרטיס הזה כבר יש העברה פתוחה" : "העדכון נכשל",
      },
      { status },
    );
  }
  await notifyCardTransfer(admin, transfer.id);
  return NextResponse.json({ ok: true, status: "awaiting_owner" });
}
