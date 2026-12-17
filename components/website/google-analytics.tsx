import { GoogleAnalytics } from "@next/third-parties/google";

/** Google Analytics לאתר הציבורי בלבד. בלי מזהה מוגדר - לא נטען כלום */
export default function Analytics() {
  const gaId = process.env.GOOGLE_ANALYTICS_GAID?.trim();
  if (!gaId) return null;
  return <GoogleAnalytics gaId={gaId} />;
}
