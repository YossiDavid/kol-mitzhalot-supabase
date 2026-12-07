import type { PostgrestError, SupabaseClient } from "@supabase/supabase-js";

/**
 * ההודעה האחרונה של החדר, כ-embed. ה-FK נקוב בשמו כי בין chat_rooms
 * ל-chat_messages יש שני קשרים (room_id ו-last_message_id).
 */
export const LAST_MESSAGE_EMBED =
  "last_message:chat_messages!chat_rooms_last_message_fk(content, created_at)";

export type LastMessage = { content: string | null; created_at: string | null };

/** embed של יחס יחיד חוזר כאובייקט (או כמערך, לפי הגרסה) */
export function firstEmbedded(value: unknown): LastMessage | null {
  const item = Array.isArray(value) ? value[0] : value;
  return item && typeof item === "object" ? (item as LastMessage) : null;
}

/** שורת המשתתף שלי בחדר - inner, כך שהסינון עליה מסנן את החדרים עצמם */
const MY_PARTICIPANT_EMBED = "me:chat_room_participants!inner(user_id)";

/**
 * החדרים שהמשתמש משתתף בהם ולא מחק, החדש קודם.
 *
 * הסינון הוא join על שורת המשתתף שלי, בשרת - ולא רשימת מזהים ב-URL.
 * שדכן עם מאות שיחות שלח in.(…) עם כל מזהי החדרים, ה-URL חרג מהמגבלה
 * (~28KB ל-730 חדרים) והבקשה נדחתה ב-400 Bad Request.
 */
export function selectMyRooms<Columns extends string>(
  supabase: SupabaseClient,
  userId: string,
  columns: Columns,
) {
  return supabase
    .from("chat_rooms")
    .select(`${columns}, ${MY_PARTICIPANT_EMBED}` as const)
    .eq("me.user_id", userId)
    .is("me.deleted_before", null)
    .order("last_message_at", { ascending: false, nullsFirst: false });
}

/** התקרה של get_users_metadata (target_user_ids[1:500]) */
const USERS_METADATA_BATCH = 500;

/**
 * שמות הצד השני בכל השיחות, דרך get_users_metadata. מזהים כפולים (כמה
 * שיחות עם אותו אדם) מאוחדים, ומעל לתקרה של הפונקציה נשלחות כמה קריאות -
 * אחרת מי שמעבר ל-500 הראשונים נשאר בלי שם.
 */
export async function fetchUsersMetadata<T>(
  supabase: SupabaseClient,
  userIds: readonly (string | null | undefined)[],
): Promise<{ byId: Map<string, T>; error: PostgrestError | null }> {
  const unique = [...new Set(userIds.filter((id): id is string => !!id))];
  const byId = new Map<string, T>();
  if (unique.length === 0) return { byId, error: null };

  const batches: string[][] = [];
  for (let i = 0; i < unique.length; i += USERS_METADATA_BATCH) {
    batches.push(unique.slice(i, i + USERS_METADATA_BATCH));
  }

  const results = await Promise.all(
    batches.map((ids) =>
      supabase.rpc("get_users_metadata", { target_user_ids: ids }),
    ),
  );

  let error: PostgrestError | null = null;
  for (const result of results) {
    if (result.error) {
      error ??= result.error;
      continue;
    }
    for (const row of (result.data ?? []) as {
      user_id: string;
      metadata: T;
    }[]) {
      byId.set(row.user_id, row.metadata);
    }
  }
  return { byId, error };
}
