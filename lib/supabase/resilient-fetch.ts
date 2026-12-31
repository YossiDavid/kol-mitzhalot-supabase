/**
 * fetch ללקוחות Supabase עם מגבלת זמן, ועם עצירה של ניסיונות רענון חוזרים.
 *
 * בלי מגבלה, כשהמסד לא מגיב כל בקשה נתקעת עד ~130 שניות ומחזיקה חיבור
 * ופונקציית שרת, ו-auth-js מנסה לרענן כל סשן שוב ושוב במשך 30 שניות. שניהם
 * מגדילים את העומס בדיוק כשהמסד צריך להתאושש.
 */

type FetchLike = typeof fetch;

/** קצת מעל ה-statement_timeout של authenticated (8 שניות): המסד מוותר קודם */
const READ_TIMEOUT_MS = 12_000;
/** כתיבה שנקטעה אולי הצליחה, ולכן מחכים לה יותר לפני שמדווחים על כשל */
const WRITE_TIMEOUT_MS = 25_000;
/** רענון שנקטע בטוח לניסיון חוזר: Supabase מקבל שוב את ה-token הקודם */
const REFRESH_TIMEOUT_MS = 10_000;
/** אחרי רענון שנכשל, אותו token לא נשלח שוב מהשרת הזה בפרק הזמן הזה */
const REFRESH_COOLDOWN_MS = 10_000;
const MAX_COOLDOWN_ENTRIES = 1_000;

function resolveUrl(input: RequestInfo | URL): string {
  if (typeof input === "string") return input;
  return input instanceof URL ? input.href : input.url;
}

function resolveMethod(input: RequestInfo | URL, init?: RequestInit): string {
  const method =
    init?.method ?? (input instanceof Request ? input.method : "GET");
  return method.toUpperCase();
}

function isTokenRefresh(url: string): boolean {
  return (
    url.includes("/auth/v1/token") && url.includes("grant_type=refresh_token")
  );
}

/** קבצים גדולים ופונקציות קצה ארוכים מטבעם, ואינם מוגבלים כאן */
function isTimeLimited(url: string): boolean {
  return url.includes("/rest/v1/") || url.includes("/auth/v1/");
}

/**
 * קריאות GET אינן מקבלות signal: React ו-Next מאחדים קריאות GET זהות באותו
 * רינדור רק כשאין signal, ובלי האיחוד היו נשלחות יותר שאילתות למסד.
 * לכן הקורא משתחרר בזמן, והבקשה עצמה מסתיימת ברקע.
 */
async function readWithTimeout(
  input: RequestInfo | URL,
  init: RequestInit | undefined,
  timeoutMs: number,
): Promise<Response> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new Error(`Supabase request timed out (${timeoutMs}ms)`)),
      timeoutMs,
    );
  });
  try {
    return await Promise.race([fetch(input, init), timeout]);
  } finally {
    clearTimeout(timer);
  }
}

async function writeWithTimeout(
  input: RequestInfo | URL,
  init: RequestInit | undefined,
  timeoutMs: number,
): Promise<Response> {
  const controller = new AbortController();
  const callerSignal = init?.signal;
  const abortFromCaller = () => controller.abort(callerSignal?.reason);
  if (callerSignal?.aborted) abortFromCaller();
  callerSignal?.addEventListener("abort", abortFromCaller, { once: true });

  const timer = setTimeout(
    () =>
      controller.abort(
        new Error(`Supabase request timed out (${timeoutMs}ms)`),
      ),
    timeoutMs,
  );
  try {
    return await fetch(input, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
    callerSignal?.removeEventListener("abort", abortFromCaller);
  }
}

/** מגבלת זמן בלבד. לדפדפן, ל-service role וללקוח הציבורי. */
export const fetchWithTimeout: FetchLike = async (input, init) => {
  const url = resolveUrl(input);
  if (!isTimeLimited(url)) return fetch(input, init);

  if (isTokenRefresh(url)) {
    const response = await writeWithTimeout(input, init, REFRESH_TIMEOUT_MS);
    // auth-js מתייחס רק ל-502/503/504 כתקלה זמנית, ועל כל 5xx אחר מוחק את
    // הסשן. תקלת שרת אינה סיבה לנתק משתמש.
    return response.status >= 500
      ? new Response(null, { status: 503, statusText: "Refresh unavailable" })
      : response;
  }

  const method = resolveMethod(input, init);
  return (method === "GET" || method === "HEAD") && !init?.signal
    ? readWithTimeout(input, init, READ_TIMEOUT_MS)
    : writeWithTimeout(input, init, WRITE_TIMEOUT_MS);
};

/** refresh token -> עד מתי לא לנסות אותו שוב */
const refreshCooldowns = new Map<string, number>();

function isCoolingDown(key: string): boolean {
  const until = refreshCooldowns.get(key);
  if (until === undefined) return false;
  if (until > Date.now()) return true;
  refreshCooldowns.delete(key);
  return false;
}

function startCooldown(key: string) {
  if (refreshCooldowns.size >= MAX_COOLDOWN_ENTRIES) refreshCooldowns.clear();
  refreshCooldowns.set(key, Date.now() + REFRESH_COOLDOWN_MS);
}

export type ServerAuthFetch = {
  fetch: FetchLike;
  /**
   * הרענון נכשל בגלל תקלה בשרת. auth-js יבקש למחוק את עוגיות ההתחברות, ומי
   * שכותב עוגיות חייב להתעלם: הסשן תקין ויתרענן כשהשירות יחזור.
   */
  hasRefreshOutage: () => boolean;
};

/**
 * fetch ללקוח שרת אחד (לבקשה אחת). auth-js מנסה שוב כשמונה פעמים אחרי שגיאה
 * זמנית. כאן שגיאת שרת מהירה מקבלת ניסיון חוזר אחד, ומה שנכשל אחריו (או
 * נתקע עד מגבלת הזמן) חוזר כשגיאה סופית.
 */
export function createServerAuthFetch(): ServerAuthFetch {
  let isRefreshOutage = false;
  let hasRetriedRefresh = false;

  const serverFetch: FetchLike = async (input, init) => {
    if (!isTokenRefresh(resolveUrl(input))) {
      return fetchWithTimeout(input, init);
    }

    const key = typeof init?.body === "string" ? init.body : "";
    if (!isCoolingDown(key)) {
      try {
        const response = await fetchWithTimeout(input, init);
        if (response.status < 500) return response;
        if (!hasRetriedRefresh) {
          hasRetriedRefresh = true;
          return response;
        }
      } catch (error) {
        console.error(
          "[supabase] token refresh failed",
          error instanceof Error ? error.message : error,
        );
      }
      startCooldown(key);
    }

    isRefreshOutage = true;
    return Response.json(
      { code: "refresh_unavailable", message: "Auth service unavailable" },
      { status: 500 },
    );
  };

  return { fetch: serverFetch, hasRefreshOutage: () => isRefreshOutage };
}
