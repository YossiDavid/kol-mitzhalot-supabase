"use client";

import { useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { NOTE_MAX_LENGTH } from "@/features/card-transfers/lib/card-transfer-model";
import {
  EMPTY_RELATION,
  RelationFields,
  relationPayload,
  type RelationFormValues,
} from "./relation-fields";

type Candidate = {
  firstName: string;
  lastName: string;
  phone: string;
  city: string;
  birthYear: string;
};

const EMPTY_CANDIDATE: Candidate = {
  firstName: "",
  lastName: "",
  phone: "",
  city: "",
  birthYear: "",
};

const CANDIDATE_FIELDS: {
  key: keyof Candidate;
  label: string;
  required?: boolean;
  inputMode?: "tel" | "numeric";
}[] = [
  { key: "firstName", label: "שם פרטי", required: true },
  { key: "lastName", label: "שם משפחה", required: true },
  { key: "phone", label: "טלפון של המיועד/ת", inputMode: "tel" },
  { key: "city", label: "עיר מגורים" },
  { key: "birthYear", label: "שנת לידה", inputMode: "numeric" },
];

/**
 * בקשה לקבל ניהול של כרטיס קיים. המבקש לא רואה אם הכרטיס נמצא: הנהלת
 * המערכת מאתרת אותו, ואז מנהל הכרטיס הנוכחי מאשר.
 */
export function TransferRequestForm() {
  const [candidate, setCandidate] = useState<Candidate>(EMPTY_CANDIDATE);
  const [relation, setRelation] = useState<RelationFormValues>(EMPTY_RELATION);
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [isPending, setIsPending] = useState(false);
  const [isDone, setIsDone] = useState(false);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    const relationValue = relationPayload(relation);
    if (!relationValue) {
      setError("יש לבחור מה הקשר שלך למיועד/ת");
      return;
    }
    setIsPending(true);
    setError(null);
    try {
      const response = await fetch("/api/v1/card-transfers/request", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ candidate, relation: relationValue, note }),
      });
      const data = (await response.json().catch(() => ({}))) as {
        error?: string;
      };
      if (!response.ok) {
        setError(data.error ?? "שליחת הבקשה נכשלה, נסו שוב");
        return;
      }
      toast.success("הבקשה נשלחה");
      setIsDone(true);
    } catch {
      setError("שליחת הבקשה נכשלה, נסו שוב");
    } finally {
      setIsPending(false);
    }
  }

  if (isDone) {
    return (
      <p role="status" data-testid="card-transfer-request-sent">
        הבקשה נשלחה להנהלת המערכת. אם הכרטיס יאותר, מנהל הכרטיס הנוכחי יתבקש
        לאשר את ההעברה, ותקבלו התראה כשהכרטיס יעבור לחשבון שלכם.
      </p>
    );
  }

  return (
    <form className="space-y-6" onSubmit={(event) => void submit(event)}>
      <fieldset className="space-y-4">
        <legend className="mb-2 text-subtitle font-semibold">
          פרטי המיועד/ת
        </legend>
        <div className="grid gap-4 sm:grid-cols-2">
          {CANDIDATE_FIELDS.map((field) => (
            <Field key={field.key}>
              <FieldLabel htmlFor={`transfer-request-${field.key}`}>
                {field.label}
                {field.required && " *"}
              </FieldLabel>
              <Input
                id={`transfer-request-${field.key}`}
                value={candidate[field.key]}
                required={field.required}
                inputMode={field.inputMode}
                maxLength={60}
                disabled={isPending}
                onChange={(event) =>
                  setCandidate({ ...candidate, [field.key]: event.target.value })
                }
              />
            </Field>
          ))}
        </div>
        <FieldDescription>
          כמה שיותר פרטים יעזרו להנהלה לאתר את הכרטיס הנכון.
        </FieldDescription>
      </fieldset>
      <RelationFields
        idPrefix="transfer-request"
        value={relation}
        onChange={setRelation}
        disabled={isPending}
      />
      <Field>
        <FieldLabel htmlFor="transfer-request-note">
          הסבר להנהלה (לא חובה)
        </FieldLabel>
        <Textarea
          id="transfer-request-note"
          value={note}
          rows={3}
          maxLength={NOTE_MAX_LENGTH}
          disabled={isPending}
          placeholder="למשל: הבן נרשם בעצמו ואנחנו רוצים לנהל את הכרטיס"
          onChange={(event) => setNote(event.target.value)}
        />
      </Field>
      {error && (
        <p role="alert" className="text-body-sm text-destructive">
          {error}
        </p>
      )}
      <Button type="submit" disabled={isPending}>
        {isPending ? "שולח..." : "שליחת הבקשה"}
      </Button>
    </form>
  );
}
