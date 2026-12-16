"use client";

import { useState } from "react";
import Link from "next/link";
import type { Route } from "next";
import { useRouter } from "next/navigation";
import { ArrowLeftRight, Copy } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  CARD_TRANSFER_STATUS_LABELS,
  INVITE_VALIDITY_DAYS,
  NOTE_MAX_LENGTH,
  type CardTransferKind,
  type CardTransferStatus,
} from "@/features/card-transfers/lib/card-transfer-model";
import {
  EMPTY_RELATION,
  RelationFields,
  relationPayload,
  type RelationFormValues,
} from "./relation-fields";

export type CardTransferSummary = {
  id: string;
  kind: CardTransferKind;
  status: CardTransferStatus;
  expiresAt: string | null;
  /** המקבל (בהזמנה אחרי שאישר) או המבקש (בבקשה) */
  recipientName: string | null;
  relationLabel: string | null;
  note: string | null;
};

const REQUEST_FAILED = "הפעולה נכשלה, נסו שוב";

async function callApi(
  url: string,
  method: "POST" | "PATCH" | "DELETE",
  body?: unknown,
): Promise<{ ok: true; data: Record<string, unknown> } | { ok: false; error: string }> {
  try {
    const response = await fetch(url, {
      method,
      headers: body ? { "Content-Type": "application/json" } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = (await response.json().catch(() => ({}))) as Record<
      string,
      unknown
    >;
    if (!response.ok) {
      return {
        ok: false,
        error: typeof data.error === "string" ? data.error : REQUEST_FAILED,
      };
    }
    return { ok: true, data };
  } catch {
    return { ok: false, error: REQUEST_FAILED };
  }
}

function formatDate(value: string | null): string {
  if (!value) return "";
  return new Intl.DateTimeFormat("he-IL", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  }).format(new Date(value));
}

/**
 * העברת ניהול הכרטיס, בכרטיס עצמו. למנהל הכרטיס: יצירת קישור הזמנה, מצב
 * ההעברה הפתוחה וביטולה, ואישור או דחייה של בקשה של מישהו אחר. למנהל
 * מערכת: מצב ההעברה והעברה ישירה. ההרשאות נאכפות בנתיבי השרת.
 */
export function CardTransferPanel({
  studentId,
  studentName,
  viewer,
  transfer,
}: {
  studentId: string;
  studentName: string;
  viewer: "owner" | "admin";
  transfer: CardTransferSummary | null;
}) {
  const router = useRouter();
  const [isBusy, setIsBusy] = useState(false);
  const [isConfirmOpen, setIsConfirmOpen] = useState(false);
  const [inviteLink, setInviteLink] = useState<string | null>(null);
  const [isDirectOpen, setIsDirectOpen] = useState(false);

  const transferUrl = `/api/v1/students/${studentId}/transfer`;

  async function createInvite() {
    setIsBusy(true);
    const result = await callApi(transferUrl, "POST");
    setIsBusy(false);
    if (!result.ok) {
      toast.error(result.error);
      return;
    }
    setInviteLink(String(result.data.link));
    router.refresh();
  }

  async function cancelTransfer() {
    if (!confirm("לבטל את העברת הניהול?")) return;
    setIsBusy(true);
    const result = await callApi(transferUrl, "DELETE");
    setIsBusy(false);
    if (!result.ok) {
      toast.error(result.error);
      return;
    }
    toast.success("ההעברה בוטלה");
    router.refresh();
  }

  async function decide(approve: boolean) {
    const question = approve
      ? `להעביר את ניהול הכרטיס של ${studentName}? אחרי ההעברה הכרטיס לא יופיע יותר בחשבון שלך.`
      : "לדחות את הבקשה?";
    if (!confirm(question)) return;
    setIsBusy(true);
    const result = await callApi(transferUrl, "PATCH", {
      transferId: transfer?.id,
      approve,
    });
    setIsBusy(false);
    if (!result.ok) {
      toast.error(result.error);
      return;
    }
    if (approve) {
      toast.success("ניהול הכרטיס הועבר");
      router.push("/app" as Route);
      return;
    }
    toast.success("הבקשה נדחתה");
    router.refresh();
  }

  return (
    <div
      className="flex flex-col gap-3 rounded-lg border bg-card px-4 py-3 text-body-sm"
      data-testid="card-transfer-panel"
    >
      <div className="flex items-start gap-2">
        <ArrowLeftRight className="mt-0.5 size-4 shrink-0" aria-hidden />
        <div className="space-y-1">
          <TransferStatusText viewer={viewer} transfer={transfer} />
        </div>
      </div>

      <div className="flex flex-wrap gap-2">
        {viewer === "owner" && !transfer && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={isBusy}
            onClick={() => setIsConfirmOpen(true)}
          >
            העברת ניהול הכרטיס
          </Button>
        )}
        {transfer?.status === "awaiting_owner" && viewer === "owner" && (
          <>
            <Button
              type="button"
              size="sm"
              disabled={isBusy}
              onClick={() => void decide(true)}
            >
              אישור והעברת הניהול
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={isBusy}
              onClick={() => void decide(false)}
            >
              דחייה
            </Button>
          </>
        )}
        {transfer &&
          (transfer.status === "awaiting_recipient" ||
            transfer.status === "awaiting_admin") && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={isBusy}
              onClick={() => void cancelTransfer()}
            >
              ביטול ההעברה
            </Button>
          )}
        {viewer === "admin" && (
          <>
            {transfer && (
              <Button asChild variant="outline" size="sm">
                <Link href={"/app/admin/card-transfers" as Route}>
                  לבקשות העברת ניהול
                </Link>
              </Button>
            )}
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setIsDirectOpen(true)}
            >
              העברה ישירה (מנהל מערכת)
            </Button>
          </>
        )}
      </div>

      <Dialog
        open={isConfirmOpen}
        onOpenChange={(open) => {
          if (isBusy) return;
          setIsConfirmOpen(open);
          if (!open) setInviteLink(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>העברת ניהול הכרטיס</DialogTitle>
            <DialogDescription>
              {inviteLink
                ? "שלחו את הקישור למי שאמור לנהל את הכרטיס. הקישור מוצג פעם אחת בלבד."
                : `ייווצר קישור אישי שאותו שולחים למי שאמור לנהל את הכרטיס של ${studentName}, למשל הורה. הוא נכנס עם החשבון שלו ומאשר, ואחרי אישור ההנהלה הניהול עובר אליו. מאותו רגע הכרטיס לא יופיע יותר בחשבון שלך, ושיחות הצ'אט שלך יישארו אצלך. הקישור בתוקף ${INVITE_VALIDITY_DAYS} ימים.`}
            </DialogDescription>
          </DialogHeader>
          {inviteLink && <InviteLink link={inviteLink} />}
          <DialogFooter>
            {inviteLink ? (
              <Button type="button" onClick={() => setIsConfirmOpen(false)}>
                סגירה
              </Button>
            ) : (
              <>
                <Button
                  type="button"
                  variant="outline"
                  disabled={isBusy}
                  onClick={() => setIsConfirmOpen(false)}
                >
                  ביטול
                </Button>
                <Button
                  type="button"
                  disabled={isBusy}
                  onClick={() => void createInvite()}
                >
                  {isBusy ? "יוצר קישור..." : "יצירת קישור"}
                </Button>
              </>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {isDirectOpen && (
        <AdminDirectTransferDialog
          studentId={studentId}
          studentName={studentName}
          onClose={() => setIsDirectOpen(false)}
        />
      )}
    </div>
  );
}

function TransferStatusText({
  viewer,
  transfer,
}: {
  viewer: "owner" | "admin";
  transfer: CardTransferSummary | null;
}) {
  if (!transfer) {
    return viewer === "owner" ? (
      <p className="text-muted-foreground">
        מישהו אחר צריך לנהל את הכרטיס, למשל הורה? אפשר להעביר אליו את הניהול.
      </p>
    ) : (
      <p className="text-muted-foreground">אין העברת ניהול פתוחה לכרטיס.</p>
    );
  }

  const who = transfer.recipientName ?? "משתמש";
  const relation = transfer.relationLabel ? ` (${transfer.relationLabel})` : "";

  switch (transfer.status) {
    case "awaiting_recipient":
      return (
        <p>
          <strong>נשלח קישור להעברת הניהול.</strong> הקישור בתוקף עד{" "}
          {formatDate(transfer.expiresAt)}. אם הקישור אבד, אפשר לבטל וליצור
          חדש.
        </p>
      );
    case "awaiting_admin":
      return (
        <p>
          <strong>
            {who}
            {relation} אישר/ה את קבלת הניהול.
          </strong>{" "}
          {viewer === "owner"
            ? "ההעברה תתבצע אחרי אישור הנהלת המערכת."
            : CARD_TRANSFER_STATUS_LABELS.awaiting_admin}
        </p>
      );
    case "awaiting_owner":
      return (
        <>
          <p>
            <strong>
              {who}
              {relation} ביקש/ה לקבל את ניהול הכרטיס.
            </strong>{" "}
            {viewer === "owner"
              ? "הנהלת המערכת בדקה ואישרה. ההעברה תתבצע רק אם תאשרו."
              : CARD_TRANSFER_STATUS_LABELS.awaiting_owner}
          </p>
          {transfer.note && (
            <p className="whitespace-pre-line text-muted-foreground">
              {transfer.note}
            </p>
          )}
        </>
      );
    default:
      return <p>{CARD_TRANSFER_STATUS_LABELS[transfer.status]}</p>;
  }
}

function InviteLink({ link }: { link: string }) {
  const whatsappText = encodeURIComponent(
    `קישור לקבלת ניהול הכרטיס במערכת קול מצהלות: ${link}`,
  );
  return (
    <div className="space-y-3">
      <div className="flex gap-2">
        <Input
          readOnly
          value={link}
          dir="ltr"
          aria-label="קישור ההעברה"
          data-testid="card-transfer-link"
          onFocus={(event) => event.currentTarget.select()}
        />
        <Button
          type="button"
          variant="outline"
          onClick={() => {
            void navigator.clipboard
              .writeText(link)
              .then(() => toast.success("הקישור הועתק"))
              .catch(() => toast.error("ההעתקה נכשלה, אפשר לסמן ולהעתיק"));
          }}
        >
          <Copy className="size-4" aria-hidden />
          העתקה
        </Button>
      </div>
      <Button asChild variant="outline" size="sm">
        <a
          href={`https://wa.me/?text=${whatsappText}`}
          target="_blank"
          rel="noreferrer"
        >
          שליחה בוואטסאפ
        </a>
      </Button>
    </div>
  );
}

function AdminDirectTransferDialog({
  studentId,
  studentName,
  onClose,
}: {
  studentId: string;
  studentName: string;
  onClose: () => void;
}) {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [relation, setRelation] = useState<RelationFormValues>(EMPTY_RELATION);
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [isPending, setIsPending] = useState(false);

  async function submit() {
    const payload = relationPayload(relation);
    if (!email.trim() || !payload) {
      setError("יש למלא אימייל ולבחור קשר");
      return;
    }
    if (
      !confirm(
        `להעביר את ניהול הכרטיס של ${studentName} ל-${email.trim()}? המנהל הנוכחי יאבד את הגישה לכרטיס.`,
      )
    ) {
      return;
    }
    setIsPending(true);
    setError(null);
    const result = await callApi(
      `/api/v1/admin/students/${studentId}/transfer`,
      "POST",
      { recipientEmail: email, relation: payload, note },
    );
    setIsPending(false);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    toast.success("ניהול הכרטיס הועבר");
    onClose();
    router.refresh();
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !isPending) onClose();
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>העברה ישירה של ניהול הכרטיס</DialogTitle>
          <DialogDescription>
            ההעברה מתבצעת מיד, בלי אישור של המנהל הנוכחי או של המקבל. יש לוודא
            את הסכמת הצדדים לפני כן. המקבל חייב חשבון רשום.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <Field>
            <FieldLabel htmlFor="direct-transfer-email">
              אימייל החשבון של המקבל
            </FieldLabel>
            <Input
              id="direct-transfer-email"
              type="email"
              dir="ltr"
              value={email}
              disabled={isPending}
              onChange={(event) => setEmail(event.target.value)}
            />
          </Field>
          <RelationFields
            idPrefix="direct-transfer"
            value={relation}
            onChange={setRelation}
            disabled={isPending}
            subject="recipient"
          />
          <Field>
            <FieldLabel htmlFor="direct-transfer-note">הערה (לא חובה)</FieldLabel>
            <Textarea
              id="direct-transfer-note"
              value={note}
              rows={2}
              maxLength={NOTE_MAX_LENGTH}
              disabled={isPending}
              onChange={(event) => setNote(event.target.value)}
            />
          </Field>
          {error && (
            <p role="alert" className="text-body-sm text-destructive">
              {error}
            </p>
          )}
        </div>
        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            disabled={isPending}
            onClick={onClose}
          >
            ביטול
          </Button>
          <Button type="button" disabled={isPending} onClick={() => void submit()}>
            {isPending ? "מעביר..." : "העברת הניהול"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
