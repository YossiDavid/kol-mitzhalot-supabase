import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";

import {
  INVITE_VALIDITY_DAYS,
  ownerDecisionSchema,
} from "@/features/card-transfers/lib/card-transfer-model";
import {
  CARD_TRANSFER_COLUMNS,
  createInviteToken,
  executeCardTransfer,
  loadOpenTransferForStudent,
  notifyCardTransfer,
  type CardTransferRow,
} from "@/features/card-transfers/lib/card-transfer-server";
import { getAppOrigin } from "@/lib/app-url";
import { createAdminClient } from "@/lib/supabase/admin";
import { describeSupabaseError } from "@/lib/supabase/describe-error";
import { createClient } from "@/lib/supabase/server";
import { hasRole } from "@/lib/user";

/**
 * העברת ניהול הכרטיס, מצד המנהל הנוכחי שלו:
 *   POST   - יצירת קישור הזמנה (המקבל מאשר, ואז ההנהלה).
 *   PATCH  - אישור או דחייה של בקשה של מישהו אחר לקבל את הניהול
 *            (אחרי שההנהלה כבר איתרה את הכרטיס ואישרה).
 *   DELETE - ביטול ההעברה הפתוחה (גם מנהל מערכת).
 */

type Context = { params: Promise<{ studentId: string }> };

async function authorize(context: Context) {
  const { studentId } = await context.params;
  if (!z.uuid().safeParse(studentId).success) {
    return {
      response: NextResponse.json({ error: "מזהה כרטיס לא תקין" }, { status: 400 }),
    } as const;
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return {
      response: NextResponse.json({ error: "Unauthorized" }, { status: 401 }),
    } as const;
  }

  const admin = createAdminClient();
  const { data: student, error } = await admin
    .from("students")
    .select("id, user_id")
    .eq("id", studentId)
    .is("deleted_at", null)
    .maybeSingle();
  if (error) {
    console.error(
      "[students/transfer] read student",
      studentId,
      describeSupabaseError(error),
    );
    return {
      response: NextResponse.json({ error: "שגיאת מסד" }, { status: 500 }),
    } as const;
  }
  if (!student) {
    return {
      response: NextResponse.json({ error: "הכרטיס לא נמצא" }, { status: 404 }),
    } as const;
  }

  return {
    user,
    admin,
    student: student as { id: string; user_id: string },
    isOwner: student.user_id === user.id,
    isAdmin: hasRole(user, "admin"),
  } as const;
}

export async function POST(_req: NextRequest, context: Context) {
  const auth = await authorize(context);
  if ("response" in auth) return auth.response;
  const { user, admin, student, isOwner } = auth;

  if (!isOwner) {
    return NextResponse.json(
      { error: "רק מנהל הכרטיס יכול להעביר את הניהול" },
      { status: 403 },
    );
  }

  const open = await loadOpenTransferForStudent(admin, student.id);
  if (open) {
    return NextResponse.json(
      { error: "כבר יש העברה פתוחה לכרטיס הזה. אפשר לבטל אותה וליצור חדשה." },
      { status: 409 },
    );
  }

  const { token, hash } = createInviteToken();
  const expiresAt = new Date(
    Date.now() + INVITE_VALIDITY_DAYS * 24 * 60 * 60 * 1000,
  ).toISOString();

  const { error } = await admin.from("card_transfers").insert({
    kind: "invite",
    status: "awaiting_recipient",
    student_id: student.id,
    from_user_id: user.id,
    created_by: user.id,
    token_hash: hash,
    expires_at: expiresAt,
  });
  if (error) {
    console.error(
      "[students/transfer] create invite",
      student.id,
      describeSupabaseError(error),
    );
    // אינדקס ייחודי: העברה פתוחה נוצרה במקביל
    const status = error.code === "23505" ? 409 : 500;
    return NextResponse.json(
      {
        error:
          status === 409
            ? "כבר יש העברה פתוחה לכרטיס הזה"
            : "יצירת הקישור נכשלה, נסו שוב",
      },
      { status },
    );
  }

  return NextResponse.json({
    ok: true,
    link: `${getAppOrigin()}/app/card-transfer/${token}`,
    expiresAt,
  });
}

export async function PATCH(req: NextRequest, context: Context) {
  const auth = await authorize(context);
  if ("response" in auth) return auth.response;
  const { user, admin, student, isOwner } = auth;

  if (!isOwner) {
    return NextResponse.json(
      { error: "רק מנהל הכרטיס יכול לאשר את ההעברה" },
      { status: 403 },
    );
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }
  const parsed = ownerDecisionSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid body" }, { status: 400 });
  }

  const { data: row, error } = await admin
    .from("card_transfers")
    .select(CARD_TRANSFER_COLUMNS)
    .eq("id", parsed.data.transferId)
    .eq("student_id", student.id)
    .maybeSingle();
  if (error) {
    console.error(
      "[students/transfer] read transfer",
      describeSupabaseError(error),
    );
    return NextResponse.json({ error: "שגיאת מסד" }, { status: 500 });
  }
  const transfer = row as CardTransferRow | null;
  if (
    !transfer ||
    transfer.status !== "awaiting_owner" ||
    transfer.from_user_id !== user.id
  ) {
    return NextResponse.json(
      { error: "הבקשה לא נמצאה או שכבר טופלה" },
      { status: 404 },
    );
  }

  if (!parsed.data.approve) {
    const { error: rejectError } = await admin
      .from("card_transfers")
      .update({
        status: "rejected",
        rejection_reason: "המנהל הנוכחי של הכרטיס לא אישר את ההעברה",
        updated_at: new Date().toISOString(),
      })
      .eq("id", transfer.id)
      .eq("status", "awaiting_owner");
    if (rejectError) {
      console.error(
        "[students/transfer] owner reject",
        describeSupabaseError(rejectError),
      );
      return NextResponse.json({ error: "העדכון נכשל" }, { status: 500 });
    }
    await notifyCardTransfer(admin, transfer.id);
    return NextResponse.json({ ok: true, status: "rejected" });
  }

  // ההנהלה כבר אישרה כשאיתרה את הכרטיס; אישור המנהל הנוכחי הוא האחרון
  const result = await executeCardTransfer(admin, transfer, {
    actorId: user.id,
    adminId: null,
  });
  if (!result.ok) {
    return NextResponse.json({ error: result.error }, { status: 409 });
  }
  return NextResponse.json({ ok: true, status: "completed" });
}

export async function DELETE(_req: NextRequest, context: Context) {
  const auth = await authorize(context);
  if ("response" in auth) return auth.response;
  const { admin, student, isOwner, isAdmin } = auth;

  if (!isOwner && !isAdmin) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const { data, error } = await admin
    .from("card_transfers")
    .update({ status: "cancelled", updated_at: new Date().toISOString() })
    .eq("student_id", student.id)
    .in("status", ["awaiting_recipient", "awaiting_admin"])
    .select("id");
  if (error) {
    console.error(
      "[students/transfer] cancel",
      student.id,
      describeSupabaseError(error),
    );
    return NextResponse.json({ error: "הביטול נכשל" }, { status: 500 });
  }
  if (!data || data.length === 0) {
    return NextResponse.json(
      { error: "אין העברה פתוחה לביטול" },
      { status: 404 },
    );
  }
  return NextResponse.json({ ok: true });
}
