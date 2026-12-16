import { z } from "zod";

import {
  AUTHOR_RELATION_LABELS,
  type AuthorRelationType,
} from "@/features/students/lib/author-info";
import { isValidPhone } from "@/lib/phone";

/**
 * העברת ניהול של כרטיס מיועד: הסטטוסים, הקשר של המקבל למיועד/ת, והסכמות
 * של הקלט. משותף לנתיבי השרת ולטפסים בדפדפן.
 */

export type CardTransferKind = "invite" | "request" | "admin";

export type CardTransferStatus =
  | "awaiting_recipient"
  | "awaiting_admin_match"
  | "awaiting_owner"
  | "awaiting_admin"
  | "completed"
  | "rejected"
  | "cancelled";

export const OPEN_TRANSFER_STATUSES: readonly CardTransferStatus[] = [
  "awaiting_recipient",
  "awaiting_admin_match",
  "awaiting_owner",
  "awaiting_admin",
];

export function isOpenTransferStatus(status: string): boolean {
  return (OPEN_TRANSFER_STATUSES as readonly string[]).includes(status);
}

export const CARD_TRANSFER_STATUS_LABELS: Record<CardTransferStatus, string> = {
  awaiting_recipient: "ממתין לאישור המקבל",
  awaiting_admin_match: "ממתין לאיתור הכרטיס",
  awaiting_owner: "ממתין לאישור המנהל הנוכחי",
  awaiting_admin: "ממתין לאישור ההנהלה",
  completed: "הועבר",
  rejected: "נדחה",
  cancelled: "בוטל",
};

export const CARD_TRANSFER_KIND_LABELS: Record<CardTransferKind, string> = {
  invite: "הזמנה מהמנהל הנוכחי",
  request: "בקשה לקבלת ניהול",
  admin: "העברה ע״י ההנהלה",
};

/** תוקף קישור ההזמנה */
export const INVITE_VALIDITY_DAYS = 7;

/** כמה בקשות פתוחות (request) משתמש אחד יכול להחזיק במקביל */
export const MAX_OPEN_REQUESTS_PER_USER = 3;

export const NOTE_MAX_LENGTH = 1000;
export const REJECTION_REASON_MAX_LENGTH = 500;
export const RELATION_OTHER_MAX_LENGTH = 100;
export const FILL_REASON_MIN_LENGTH = 5;
export const FILL_REASON_MAX_LENGTH = 500;

/**
 * הקשר של המקבל למיועד/ת. "self" = המיועד/ת עצמו/ה. השאר כמו בטופס הכרטיס
 * (AUTHOR_RELATION_LABELS), וקובעים את card_for: אב/אם -> child, אחר -> other.
 */
export type TransferRelationType = "self" | AuthorRelationType;

export const TRANSFER_RELATION_LABELS: Record<TransferRelationType, string> = {
  self: "אני המיועד/ת",
  ...AUTHOR_RELATION_LABELS,
};

export const TRANSFER_RELATION_TYPES = Object.keys(
  TRANSFER_RELATION_LABELS,
) as [TransferRelationType, ...TransferRelationType[]];

export function isThirdPartyRelation(type: TransferRelationType): boolean {
  return type !== "self" && type !== "father" && type !== "mother";
}

/** תיאור הקשר להצגה: בבחירה "אחר" - הטקסט החופשי */
export function relationDisplayLabel(
  type: string | null,
  other: string | null,
): string {
  if (!type) return "-";
  if (type === "other" && other?.trim()) return other.trim();
  return TRANSFER_RELATION_LABELS[type as TransferRelationType] ?? type;
}

const trimmed = (max: number) => z.string().trim().max(max);

/**
 * הקשר שהמקבל מצהיר עליו. צד שלישי (לא המיועד/ת ולא הורה) חייב להסביר למה
 * הוא מנהל את הכרטיס, ולציין אם הוא מכיר היטב את המיועד/ת - כמו בטופס הכרטיס.
 */
export const relationSchema = z
  .object({
    relationType: z.enum(TRANSFER_RELATION_TYPES),
    relationOther: trimmed(RELATION_OTHER_MAX_LENGTH).optional().default(""),
    fillReason: trimmed(FILL_REASON_MAX_LENGTH).optional().default(""),
    knowsWell: z.boolean().nullable().optional().default(null),
  })
  .superRefine((value, ctx) => {
    if (value.relationType === "other" && !value.relationOther) {
      ctx.addIssue({
        code: "custom",
        path: ["relationOther"],
        message: "יש לפרט מה הקשר למיועד/ת",
      });
    }
    if (isThirdPartyRelation(value.relationType)) {
      if (value.fillReason.length < FILL_REASON_MIN_LENGTH) {
        ctx.addIssue({
          code: "custom",
          path: ["fillReason"],
          message: "יש להסביר למה הכרטיס מנוהל על ידך ולא על ידי המיועד/ת או ההורים",
        });
      }
      if (value.knowsWell === null) {
        ctx.addIssue({
          code: "custom",
          path: ["knowsWell"],
          message: "יש לציין אם את/ה מכיר/ה היטב את המיועד/ת",
        });
      }
    }
  });

export type TransferRelation = z.infer<typeof relationSchema>;

export const acceptInviteSchema = z.object({
  token: z.string().min(20).max(200),
  relation: relationSchema,
  note: trimmed(NOTE_MAX_LENGTH).optional().default(""),
});

export const transferRequestSchema = z.object({
  candidate: z.object({
    firstName: trimmed(60).min(1, "שם פרטי חובה"),
    lastName: trimmed(60).min(1, "שם משפחה חובה"),
    phone: trimmed(20)
      .optional()
      .default("")
      .refine((v) => !v || isValidPhone(v), "מספר הטלפון אינו תקין"),
    city: trimmed(60).optional().default(""),
    birthYear: trimmed(20).optional().default(""),
  }),
  relation: relationSchema,
  note: trimmed(NOTE_MAX_LENGTH).optional().default(""),
});

export type RequestedCandidate = z.infer<
  typeof transferRequestSchema
>["candidate"];

export const ownerDecisionSchema = z.object({
  transferId: z.uuid(),
  approve: z.boolean(),
});

export const adminDecisionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("approve") }),
  z.object({
    action: z.literal("reject"),
    reason: trimmed(REJECTION_REASON_MAX_LENGTH).optional().default(""),
  }),
  z.object({
    action: z.literal("match"),
    /** מזהה הכרטיס, או קישור לכרטיס שהמזהה בתוכו */
    card: z.string().trim().min(1).max(300),
  }),
]);

export const adminDirectTransferSchema = z.object({
  recipientEmail: z
    .string()
    .trim()
    .toLowerCase()
    .pipe(z.email("כתובת אימייל לא תקינה")),
  relation: relationSchema,
  note: trimmed(NOTE_MAX_LENGTH).optional().default(""),
});

const UUID_IN_TEXT =
  /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

/** מזהה כרטיס מתוך מזהה או קישור (/app/students/<id>). null כשאין */
export function parseCardReference(value: string): string | null {
  const match = value.match(UUID_IN_TEXT);
  return match ? match[0].toLowerCase() : null;
}

/** קוד שגיאה מהמסד -> הודעה למשתמש */
export function transferErrorMessage(code: string | undefined): string {
  switch (code) {
    case "owner_changed":
      return "מנהל הכרטיס התחלף מאז שהבקשה נוצרה, ולכן היא כבר לא בתוקף";
    case "already_owner":
      return "המקבל כבר מנהל את הכרטיס";
    case "student_not_found":
      return "הכרטיס לא נמצא או שנמחק";
    case "transfer_not_open":
      return "הבקשה כבר טופלה";
    default:
      return "ההעברה נכשלה, נסו שוב";
  }
}

/** הקוד הראשון מהמסד שמוכר לנו, מתוך הודעת השגיאה */
export function transferErrorCode(message: string | undefined): string | undefined {
  const known = [
    "owner_changed",
    "already_owner",
    "student_not_found",
    "transfer_not_open",
    "transfer_incomplete",
    "transfer_not_found",
  ];
  return known.find((code) => message?.includes(code));
}
