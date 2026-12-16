import { NextRequest, NextResponse } from "next/server";

import { acceptInviteSchema } from "@/features/card-transfers/lib/card-transfer-model";
import {
  isInviteExpired,
  loadTransferByToken,
  notifyCardTransfer,
  relationColumns,
} from "@/features/card-transfers/lib/card-transfer-server";
import { createAdminClient } from "@/lib/supabase/admin";
import { describeSupabaseError } from "@/lib/supabase/describe-error";
import { createClient } from "@/lib/supabase/server";

/**
 * המקבל של קישור הזמנה מאשר שהוא מקבל את ניהול הכרטיס ומצהיר על הקשר שלו
 * למיועד/ת. ההעברה עצמה מתבצעת רק אחרי אישור ההנהלה.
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
  const parsed = acceptInviteSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error:
          parsed.error.issues[0]?.message ?? "חלק מהפרטים חסרים או לא תקינים",
      },
      { status: 400 },
    );
  }
  const { token, relation, note } = parsed.data;

  const admin = createAdminClient();
  const transfer = await loadTransferByToken(admin, token);
  if (
    !transfer ||
    transfer.kind !== "invite" ||
    transfer.status !== "awaiting_recipient"
  ) {
    return NextResponse.json(
      { error: "הקישור אינו בתוקף. אפשר לבקש ממנהל הכרטיס קישור חדש." },
      { status: 404 },
    );
  }
  if (isInviteExpired(transfer)) {
    return NextResponse.json(
      { error: "תוקף הקישור פג. אפשר לבקש ממנהל הכרטיס קישור חדש." },
      { status: 410 },
    );
  }
  if (transfer.from_user_id === user.id) {
    return NextResponse.json(
      {
        error:
          "את/ה כבר מנהל/ת את הכרטיס. את הקישור שולחים למי שאמור לקבל את הניהול.",
      },
      { status: 409 },
    );
  }

  const now = new Date().toISOString();
  const { data, error } = await admin
    .from("card_transfers")
    .update({
      status: "awaiting_admin",
      to_user_id: user.id,
      recipient_accepted_at: now,
      note: note || null,
      ...relationColumns(relation),
      updated_at: now,
    })
    .eq("id", transfer.id)
    .eq("status", "awaiting_recipient")
    .select("id");
  if (error) {
    console.error(
      "[card-transfers/accept] update",
      transfer.id,
      describeSupabaseError(error),
    );
    return NextResponse.json({ error: "האישור נכשל, נסו שוב" }, { status: 500 });
  }
  if (!data || data.length === 0) {
    return NextResponse.json({ error: "הקישור כבר נוצל" }, { status: 409 });
  }

  await notifyCardTransfer(admin, transfer.id);
  return NextResponse.json({ ok: true });
}
