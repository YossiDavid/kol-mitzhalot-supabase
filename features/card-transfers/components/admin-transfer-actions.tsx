"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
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
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ApplicationTextDialog } from "@/features/admin/components/application-text-dialog";
import {
  REJECTION_REASON_MAX_LENGTH,
  type CardTransferStatus,
} from "@/features/card-transfers/lib/card-transfer-model";

async function decide(
  transferId: string,
  body: Record<string, string>,
): Promise<string | null> {
  try {
    const response = await fetch(`/api/v1/admin/card-transfers/${transferId}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if (response.ok) return null;
    const data = (await response.json().catch(() => ({}))) as {
      error?: string;
    };
    return data.error ?? "הפעולה נכשלה, נסו שוב";
  } catch {
    return "הפעולה נכשלה, נסו שוב";
  }
}

/** פעולות מנהל על העברה פתוחה: אישור, דחייה, ושיוך כרטיס לבקשה */
export function AdminTransferActions({
  transferId,
  status,
}: {
  transferId: string;
  status: CardTransferStatus;
}) {
  const router = useRouter();
  const [rejectOpen, setRejectOpen] = useState(false);
  const [matchOpen, setMatchOpen] = useState(false);
  const [card, setCard] = useState("");
  const [matchError, setMatchError] = useState<string | null>(null);
  const [isPending, setIsPending] = useState(false);

  async function approve() {
    if (
      !confirm(
        "לאשר את ההעברה? הכרטיס יעבור מיד למנהל החדש, והמנהל הקודם יאבד את הגישה אליו.",
      )
    ) {
      return;
    }
    setIsPending(true);
    const error = await decide(transferId, { action: "approve" });
    setIsPending(false);
    if (error) {
      toast.error(error);
      return;
    }
    toast.success("הכרטיס הועבר");
    router.refresh();
  }

  async function match(event: React.FormEvent) {
    event.preventDefault();
    setIsPending(true);
    setMatchError(null);
    const error = await decide(transferId, { action: "match", card });
    setIsPending(false);
    if (error) {
      setMatchError(error);
      return;
    }
    toast.success("הבקשה נשלחה לאישור מנהל הכרטיס");
    setMatchOpen(false);
    router.refresh();
  }

  return (
    <div className="flex flex-wrap items-center justify-end gap-2">
      {status === "awaiting_admin" && (
        <Button
          size="sm"
          disabled={isPending}
          onClick={() => void approve()}
          data-testid="card-transfer-approve"
        >
          {isPending ? "מעביר..." : "אישור והעברה"}
        </Button>
      )}
      {status === "awaiting_admin_match" && (
        <Button
          size="sm"
          disabled={isPending}
          onClick={() => setMatchOpen(true)}
          data-testid="card-transfer-match"
        >
          שיוך כרטיס
        </Button>
      )}
      <Button
        size="sm"
        variant="destructive"
        disabled={isPending}
        onClick={() => setRejectOpen(true)}
        data-testid="card-transfer-reject"
      >
        דחייה
      </Button>

      <ApplicationTextDialog
        open={rejectOpen}
        onOpenChange={setRejectOpen}
        title="דחיית העברת הניהול"
        description="הסיבה תוצג למבקש בהתראה."
        fieldLabel="סיבת הדחייה (לא חובה)"
        submitLabel="דחייה"
        pendingLabel="דוחה..."
        maxLength={REJECTION_REASON_MAX_LENGTH}
        isRequired={false}
        isDestructive
        onSubmit={async (reason) => {
          const error = await decide(transferId, { action: "reject", reason });
          if (!error) {
            toast.success("הבקשה נדחתה");
            router.refresh();
          }
          return error;
        }}
      />

      <Dialog
        open={matchOpen}
        onOpenChange={(next) => !isPending && setMatchOpen(next)}
      >
        <DialogContent>
          <form onSubmit={(event) => void match(event)}>
            <DialogHeader>
              <DialogTitle>שיוך הכרטיס המבוקש</DialogTitle>
              <DialogDescription>
                הדביקו את הקישור לכרטיס (או את המזהה שלו). השיוך נחשב לאישור
                ההנהלה, והבקשה תישלח לאישור מנהל הכרטיס הנוכחי.
              </DialogDescription>
            </DialogHeader>
            <div className="my-4 space-y-2">
              <Label htmlFor={`match-card-${transferId}`}>קישור לכרטיס</Label>
              <Input
                id={`match-card-${transferId}`}
                dir="ltr"
                value={card}
                required
                maxLength={300}
                disabled={isPending}
                onChange={(event) => setCard(event.target.value)}
              />
              {matchError && (
                <p role="alert" className="text-body-sm text-destructive">
                  {matchError}
                </p>
              )}
            </div>
            <DialogFooter>
              <Button type="submit" disabled={isPending || !card.trim()}>
                {isPending ? "שולח..." : "שיוך ושליחה למנהל הכרטיס"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
