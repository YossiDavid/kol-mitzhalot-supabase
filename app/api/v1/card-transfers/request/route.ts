import { NextRequest, NextResponse } from "next/server";

import {
  MAX_OPEN_REQUESTS_PER_USER,
  transferRequestSchema,
} from "@/features/card-transfers/lib/card-transfer-model";
import {
  notifyCardTransfer,
  relationColumns,
} from "@/features/card-transfers/lib/card-transfer-server";
import { createAdminClient } from "@/lib/supabase/admin";
import { describeSupabaseError } from "@/lib/supabase/describe-error";
import { createClient } from "@/lib/supabase/server";

/**
 * בקשה לקבל ניהול של כרטיס קיים (למשל הורה, כשהמיועד/ת נרשם/ה בעצמו/ה).
 * המבקש לא רואה כרטיסים של אחרים, ולכן הוא מוסר פרטים מזהים, וההנהלה מאתרת
 * את הכרטיס. התשובה זהה בין אם כרטיס כזה קיים ובין אם לא, כדי שאי אפשר יהיה
 * לברר דרכה מי רשום במערכת.
 */
export async function POST(req: NextRequest) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }
  const parsed = transferRequestSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error:
          parsed.error.issues[0]?.message ?? "חלק מהפרטים חסרים או לא תקינים",
      },
      { status: 400 },
    );
  }
  const { candidate, relation, note } = parsed.data;

  const admin = createAdminClient();
  const { count, error: countError } = await admin
    .from("card_transfers")
    .select("id", { count: "exact", head: true })
    .eq("created_by", user.id)
    .eq("kind", "request")
    .in("status", ["awaiting_admin_match", "awaiting_owner"]);
  if (countError) {
    console.error(
      "[card-transfers/request] count",
      describeSupabaseError(countError),
    );
    return NextResponse.json({ error: "שגיאת מסד" }, { status: 500 });
  }
  if ((count ?? 0) >= MAX_OPEN_REQUESTS_PER_USER) {
    return NextResponse.json(
      {
        error:
          "יש לך כבר כמה בקשות פתוחות. אפשר לשלוח בקשה נוספת אחרי שההנהלה תטפל בהן.",
      },
      { status: 429 },
    );
  }

  const { data, error } = await admin
    .from("card_transfers")
    .insert({
      kind: "request",
      status: "awaiting_admin_match",
      to_user_id: user.id,
      created_by: user.id,
      requested_candidate: candidate,
      note: note || null,
      recipient_accepted_at: new Date().toISOString(),
      ...relationColumns(relation),
    })
    .select("id")
    .single();
  if (error || !data) {
    console.error(
      "[card-transfers/request] insert",
      error ? describeSupabaseError(error) : "no row",
    );
    return NextResponse.json(
      { error: "שליחת הבקשה נכשלה, נסו שוב" },
      { status: 500 },
    );
  }

  await notifyCardTransfer(admin, data.id);
  return NextResponse.json({ ok: true });
}
