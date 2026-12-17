import { createAdminClient } from "@/lib/supabase/admin";

import type { CardTransferSummary } from "@/features/card-transfers/components/card-transfer-panel";
import { relationDisplayLabel } from "./card-transfer-model";
import {
  loadOpenTransferForStudent,
  loadUserSummary,
} from "./card-transfer-server";

/**
 * ההעברה הפתוחה של כרטיס, בצורה שהפאנל בכרטיס מציג. הקורא אחראי לוודא שהצופה
 * הוא מנהל הכרטיס או מנהל מערכת (service role).
 */
export async function loadCardTransferSummary(
  studentId: string,
): Promise<CardTransferSummary | null> {
  const admin = createAdminClient();
  const row = await loadOpenTransferForStudent(admin, studentId);
  if (!row) return null;

  const recipient =
    row.status === "awaiting_recipient"
      ? null
      : await loadUserSummary(admin, row.to_user_id);

  return {
    id: row.id,
    kind: row.kind,
    status: row.status,
    expiresAt: row.expires_at,
    recipientName: recipient?.name ?? recipient?.email ?? null,
    relationLabel: row.relation_type
      ? relationDisplayLabel(row.relation_type, row.relation_other)
      : null,
    note: row.note,
  };
}
