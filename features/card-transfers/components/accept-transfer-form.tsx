"use client";

import { useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Field, FieldLabel } from "@/components/ui/field";
import { Textarea } from "@/components/ui/textarea";
import { NOTE_MAX_LENGTH } from "@/features/card-transfers/lib/card-transfer-model";
import {
  EMPTY_RELATION,
  RelationFields,
  relationPayload,
  type RelationFormValues,
} from "./relation-fields";

/** המקבל של קישור ההזמנה מאשר את קבלת הניהול */
export function AcceptTransferForm({
  token,
  studentName,
}: {
  token: string;
  studentName: string;
}) {
  const [relation, setRelation] = useState<RelationFormValues>(EMPTY_RELATION);
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [isPending, setIsPending] = useState(false);
  const [isDone, setIsDone] = useState(false);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    const payload = relationPayload(relation);
    if (!payload) {
      setError("יש לבחור מה הקשר שלך למיועד/ת");
      return;
    }
    setIsPending(true);
    setError(null);
    try {
      const response = await fetch("/api/v1/card-transfers/accept", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token, relation: payload, note }),
      });
      const data = (await response.json().catch(() => ({}))) as {
        error?: string;
      };
      if (!response.ok) {
        setError(data.error ?? "האישור נכשל, נסו שוב");
        return;
      }
      toast.success("האישור התקבל");
      setIsDone(true);
    } catch {
      setError("האישור נכשל, נסו שוב");
    } finally {
      setIsPending(false);
    }
  }

  if (isDone) {
    return (
      <p role="status" data-testid="card-transfer-accepted">
        תודה. הבקשה הועברה לאישור הנהלת המערכת. אחרי האישור הכרטיס של{" "}
        {studentName} יופיע בחשבון שלך, ותקבלו על כך התראה.
      </p>
    );
  }

  return (
    <form className="space-y-4" onSubmit={(event) => void submit(event)}>
      <RelationFields
        idPrefix="accept-transfer"
        value={relation}
        onChange={setRelation}
        disabled={isPending}
      />
      <Field>
        <FieldLabel htmlFor="accept-transfer-note">
          הערה להנהלה (לא חובה)
        </FieldLabel>
        <Textarea
          id="accept-transfer-note"
          value={note}
          rows={3}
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
      <Button type="submit" disabled={isPending}>
        {isPending ? "שולח..." : "אישור קבלת הניהול"}
      </Button>
    </form>
  );
}
