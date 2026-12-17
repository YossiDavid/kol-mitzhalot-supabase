import { createHash, randomBytes } from "node:crypto";

import type { User } from "@supabase/supabase-js";

import { buildAuthorInfo } from "@/features/students/lib/author-info";
import { recordActivity } from "@/features/admin/lib/record-activity";
import { createAdminClient } from "@/lib/supabase/admin";
import { describeSupabaseError } from "@/lib/supabase/describe-error";
import { resolveDisplayName } from "@/lib/user-display-name";

import {
  KNOWS_WELL_NO,
  KNOWS_WELL_YES,
} from "@/features/students/lib/author-info";
import {
  isThirdPartyRelation,
  transferErrorCode,
  transferErrorMessage,
  type CardTransferKind,
  type CardTransferStatus,
  type TransferRelation,
} from "./card-transfer-model";

/**
 * צד השרת של העברת ניהול כרטיס. הכול ב-service role: לטבלה card_transfers
 * אין מדיניות RLS למשתמשים, וכל נתיב בודק בעצמו מי המבקש לפני הקריאה לכאן.
 */

type AdminClient = ReturnType<typeof createAdminClient>;

export type CardTransferRow = {
  id: string;
  kind: CardTransferKind;
  status: CardTransferStatus;
  student_id: string | null;
  from_user_id: string | null;
  to_user_id: string | null;
  created_by: string | null;
  expires_at: string | null;
  relation_type: string | null;
  relation_other: string | null;
  fill_reason: string | null;
  knows_well: boolean | null;
  requested_candidate: Record<string, string> | null;
  note: string | null;
  recipient_accepted_at: string | null;
  owner_approved_at: string | null;
  admin_decided_at: string | null;
  admin_decided_by: string | null;
  rejection_reason: string | null;
  completed_at: string | null;
  created_at: string;
};

export const CARD_TRANSFER_COLUMNS =
  "id, kind, status, student_id, from_user_id, to_user_id, created_by, expires_at, relation_type, relation_other, fill_reason, knows_well, requested_candidate, note, recipient_accepted_at, owner_approved_at, admin_decided_at, admin_decided_by, rejection_reason, completed_at, created_at";

/** טוקן לקישור ההזמנה. נשמר רק ה-hash שלו */
export function createInviteToken(): { token: string; hash: string } {
  const token = randomBytes(32).toString("base64url");
  return { token, hash: hashInviteToken(token) };
}

export function hashInviteToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export function isInviteExpired(row: Pick<CardTransferRow, "expires_at">) {
  return !!row.expires_at && new Date(row.expires_at).getTime() < Date.now();
}

/** ההעברה הפתוחה של כרטיס, אם יש (לכל כרטיס לכל היותר אחת) */
export async function loadOpenTransferForStudent(
  admin: AdminClient,
  studentId: string,
): Promise<CardTransferRow | null> {
  const { data, error } = await admin
    .from("card_transfers")
    .select(CARD_TRANSFER_COLUMNS)
    .eq("student_id", studentId)
    .in("status", ["awaiting_recipient", "awaiting_owner", "awaiting_admin"])
    .maybeSingle();
  if (error) {
    console.error(
      "[card-transfers] load open",
      studentId,
      describeSupabaseError(error),
    );
    return null;
  }
  return (data as CardTransferRow | null) ?? null;
}

export async function loadTransferByToken(
  admin: AdminClient,
  token: string,
): Promise<CardTransferRow | null> {
  const { data, error } = await admin
    .from("card_transfers")
    .select(CARD_TRANSFER_COLUMNS)
    .eq("token_hash", hashInviteToken(token))
    .maybeSingle();
  if (error) {
    console.error("[card-transfers] load by token", describeSupabaseError(error));
    return null;
  }
  return (data as CardTransferRow | null) ?? null;
}

export type UserSummary = {
  id: string;
  name: string | null;
  email: string | null;
  phone: string | null;
};

export async function loadUserSummary(
  admin: AdminClient,
  userId: string | null,
): Promise<UserSummary | null> {
  if (!userId) return null;
  try {
    const { data, error } = await admin.auth.admin.getUserById(userId);
    if (error || !data.user) return null;
    return summarizeUser(data.user);
  } catch (error) {
    console.error("[card-transfers] getUserById", error);
    return null;
  }
}

export function summarizeUser(user: User): UserSummary {
  const { firstName, lastName } = resolveDisplayName(user);
  const name = [firstName, lastName].filter(Boolean).join(" ").trim();
  const metaPhone = user.user_metadata?.phone;
  return {
    id: user.id,
    name: name || null,
    email: user.email ?? null,
    phone:
      (typeof metaPhone === "string" && metaPhone.trim()) || user.phone || null,
  };
}

/**
 * פרטי "ממלא הכרטיס" אחרי ההעברה: המקבל הוא מנהל הכרטיס החדש, ולכן הוא איש
 * הקשר. אותו מבנה כמו בטופס הכרטיס (buildAuthorInfo), עם card_for שנגזר מהקשר.
 */
export function buildTransferAuthorInfo(
  recipient: UserSummary,
  relation: TransferRelation,
) {
  const cardFor =
    relation.relationType === "self"
      ? "self"
      : isThirdPartyRelation(relation.relationType)
        ? "other"
        : "child";
  const info = buildAuthorInfo(cardFor, {
    name: recipient.name ?? "",
    phone: recipient.phone ?? "",
    email: recipient.email ?? "",
    relationType: relation.relationType === "self" ? "" : relation.relationType,
    relation: relation.relationOther,
    knowsWell:
      relation.knowsWell === null
        ? ""
        : relation.knowsWell
          ? KNOWS_WELL_YES
          : KNOWS_WELL_NO,
    fillReason: relation.fillReason,
  });
  // fillReason נשאר במפתח גם כשהוא ריק: ה-trigger במסד מעביר אותו ל-
  // student_private ומנקה הסבר ישן של ממלא קודם
  return { ...info, fillReason: info.fillReason };
}

export function relationColumns(relation: TransferRelation) {
  const isThirdParty = isThirdPartyRelation(relation.relationType);
  return {
    relation_type: relation.relationType,
    relation_other:
      relation.relationType === "other" ? relation.relationOther || null : null,
    fill_reason: isThirdParty ? relation.fillReason || null : null,
    knows_well: isThirdParty ? relation.knowsWell : null,
  };
}

export function relationFromRow(row: CardTransferRow): TransferRelation {
  return {
    relationType: (row.relation_type ??
      "other") as TransferRelation["relationType"],
    relationOther: row.relation_other ?? "",
    fillReason: row.fill_reason ?? "",
    knowsWell: row.knows_well,
  };
}

export async function notifyCardTransfer(
  admin: AdminClient,
  transferId: string,
): Promise<void> {
  const { error } = await admin.rpc("notify_card_transfer", {
    p_transfer_id: transferId,
  });
  if (error) {
    console.error(
      "[card-transfers] notify",
      transferId,
      describeSupabaseError(error),
    );
  }
}

export type ExecuteResult = { ok: true } | { ok: false; error: string };

/**
 * מבצע העברה שכל האישורים שלה התקבלו. אטומי במסד (execute_card_transfer),
 * כולל ההתראות. ההרשאה לבצע נבדקת אצל הקורא.
 */
export async function executeCardTransfer(
  admin: AdminClient,
  row: CardTransferRow,
  options: { actorId: string; adminId: string | null },
): Promise<ExecuteResult> {
  const recipient = await loadUserSummary(admin, row.to_user_id);
  if (!recipient) {
    return { ok: false, error: "חשבון המקבל לא נמצא" };
  }
  const relation = relationFromRow(row);

  const { error } = await admin.rpc("execute_card_transfer", {
    p_transfer_id: row.id,
    p_author_info: buildTransferAuthorInfo(recipient, relation),
    p_admin_id: options.adminId,
  });
  if (error) {
    const code = transferErrorCode(error.message);
    console.error(
      "[card-transfers] execute",
      row.id,
      describeSupabaseError(error),
    );
    return { ok: false, error: transferErrorMessage(code) };
  }

  const { data: student } = await admin
    .from("students")
    .select("first_name, last_name")
    .eq("id", row.student_id ?? "")
    .maybeSingle();
  await recordActivity(admin, {
    actorId: options.actorId,
    action: "student.transferred",
    entityType: "student",
    entityId: row.student_id,
    summary:
      [student?.first_name, student?.last_name].filter(Boolean).join(" ") ||
      "כרטיס",
    details: {
      kind: row.kind,
      relation_type: row.relation_type,
    },
  });

  return { ok: true };
}
