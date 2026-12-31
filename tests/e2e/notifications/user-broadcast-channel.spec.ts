import { expect, test } from "@playwright/test";
import type { SupabaseClient } from "@supabase/supabase-js";

import { CARD_MANAGER_EMAIL, clientAs } from "../chats/context-fixtures";
import {
  TEST_USER_EMAIL,
  createServiceClient,
  ensureCardManagerId,
  getTestUserId,
} from "../shidduchim/fixtures";

/**
 * הערוץ הפרטי user:<id>: רק בעליו מצטרף אליו ומקבל את העדכונים, ואיש אינו
 * יכול לשלוח בו הודעות מהדפדפן.
 */
const TITLE = `ערוץ-פרטי-${Date.now()}`;
const TIMEOUT_MS = 15_000;

let svc: SupabaseClient;
let owner: SupabaseClient;
let stranger: SupabaseClient;
let ownerId: string;

/** מצטרף לערוץ של ownerId ומחזיר את תוצאת ההצטרפות ואת מה שהתקבל */
async function joinOwnerChannel(client: SupabaseClient) {
  const received: string[] = [];
  await client.realtime.setAuth();
  const channel = client.channel(`user:${ownerId}`, {
    config: { private: true, broadcast: { self: true, ack: true } },
  });
  channel.on("broadcast", { event: "*" }, (message) => {
    received.push(JSON.stringify(message));
  });
  const status = await new Promise<string>((resolve) => {
    channel.subscribe((next) => resolve(next));
  });
  return { channel, status, received };
}

test.describe("ערוץ העדכונים הפרטי של המשתמש", () => {
  test.beforeAll(async () => {
    svc = createServiceClient();
    ownerId = await getTestUserId(svc);
    await ensureCardManagerId(svc);
    owner = await clientAs(svc, TEST_USER_EMAIL);
    stranger = await clientAs(svc, CARD_MANAGER_EMAIL);
  });

  test.afterAll(async () => {
    await owner.removeAllChannels();
    await stranger.removeAllChannels();
    await svc.from("notifications").delete().eq("title", TITLE);
  });

  test("הבעלים מקבל את ההתראה שלו; משתמש אחר נדחה", async () => {
    const mine = await joinOwnerChannel(owner);
    const theirs = await joinOwnerChannel(stranger);
    expect(mine.status).toBe("SUBSCRIBED");
    expect(theirs.status).toBe("CHANNEL_ERROR");

    const { error } = await svc
      .from("notifications")
      .insert({ user_id: ownerId, type: "chat_message", title: TITLE });
    expect(error).toBeNull();

    await expect
      .poll(() => mine.received.join(), { timeout: TIMEOUT_MS })
      .toContain(TITLE);
    expect(theirs.received).toEqual([]);

    // גם הבעלים אינו יכול לשלוח בערוץ: רק טריגרים במסד שולחים בו
    const countBefore = mine.received.length;
    const result = await mine.channel.send({
      type: "broadcast",
      event: "notification",
      payload: { notification: { id: "forged" } },
    });
    expect(result).not.toBe("ok");
    expect(mine.received.length).toBe(countBefore);
  });
});
