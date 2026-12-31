import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";

import { createServerClient } from "@supabase/ssr";
import { test, expect } from "@playwright/test";

import { createServerAuthFetch } from "../../../lib/supabase/resilient-fetch";

/**
 * תקלה בשירות ההתחברות של Supabase, מול שרת מדומה: רענון הסשן אינו נשלח שוב
 * ושוב, והמשתמש אינו מאבד את עוגיות ההתחברות. בלי מסד ובלי דפדפן.
 */
let server: Server;
let baseUrl: string;
let refreshCount = 0;
let refreshStatus = 503;

test.beforeAll(async () => {
  server = createServer((_request, response) => {
    refreshCount += 1;
    response.writeHead(refreshStatus, { "content-type": "application/json" });
    response.end(
      JSON.stringify(
        refreshStatus === 400
          ? { code: "refresh_token_not_found", message: "Invalid token" }
          : { message: "down" },
      ),
    );
  });
  await new Promise<void>((resolve) =>
    server.listen(0, "127.0.0.1", () => resolve()),
  );
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

test.afterAll(() => {
  server.close();
});

test.beforeEach(() => {
  refreshCount = 0;
});

/** לקוח שרת כמו ב-lib/supabase/server.ts, עם סשן שפג תוקפו */
function createClientWithExpiredSession(refreshToken: string) {
  const session = {
    access_token: "header.payload.signature",
    refresh_token: refreshToken,
    token_type: "bearer",
    expires_in: 3600,
    expires_at: Math.floor(Date.now() / 1000) - 60,
    user: { id: "user" },
  };
  const cookie = {
    name: "sb-127-auth-token",
    value: `base64-${Buffer.from(JSON.stringify(session)).toString("base64url")}`,
  };
  const writtenCookies: string[] = [];
  const authFetch = createServerAuthFetch();
  const client = createServerClient(baseUrl, "test-key", {
    global: { fetch: authFetch.fetch },
    cookies: {
      getAll: () => [cookie],
      setAll: (cookiesToSet) => {
        if (authFetch.hasRefreshOutage()) return;
        writtenCookies.push(...cookiesToSet.map(({ name }) => name));
      },
    },
  });
  return { client, writtenCookies };
}

for (const status of [500, 503]) {
  test(`תקלת ${status} ברענון: שני ניסיונות לכל היותר, והסשן נשמר`, async () => {
    refreshStatus = status;
    const token = `outage-${status}`;

    const first = createClientWithExpiredSession(token);
    const { data } = await first.client.auth.getUser();
    expect(data.user).toBeNull();
    expect(refreshCount).toBeGreaterThan(0);
    expect(refreshCount).toBeLessThanOrEqual(2);
    expect(first.writtenCookies).toEqual([]);

    // בקשה נוספת של אותו משתמש מיד אחר כך אינה פונה לשירות בכלל
    const countAfterFirst = refreshCount;
    const second = createClientWithExpiredSession(token);
    await second.client.auth.getUser();
    expect(refreshCount).toBe(countAfterFirst);
    expect(second.writtenCookies).toEqual([]);
  });
}

test("סשן שבוטל באמת עדיין מנתק את המשתמש", async () => {
  refreshStatus = 400;
  const { client, writtenCookies } = createClientWithExpiredSession("revoked");
  await client.auth.getUser();
  expect(refreshCount).toBe(1);
  expect(writtenCookies).toContain("sb-127-auth-token");
});
