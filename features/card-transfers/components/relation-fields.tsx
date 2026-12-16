"use client";

import { Field, FieldLabel, FieldDescription } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  NativeSelect,
  NativeSelectOption,
} from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import {
  FILL_REASON_MAX_LENGTH,
  RELATION_OTHER_MAX_LENGTH,
  TRANSFER_RELATION_LABELS,
  TRANSFER_RELATION_TYPES,
  isThirdPartyRelation,
  type TransferRelationType,
} from "@/features/card-transfers/lib/card-transfer-model";

export type RelationFormValues = {
  relationType: TransferRelationType | "";
  relationOther: string;
  fillReason: string;
  knowsWell: boolean | null;
};

export const EMPTY_RELATION: RelationFormValues = {
  relationType: "",
  relationOther: "",
  fillReason: "",
  knowsWell: null,
};

/**
 * הקשר של מנהל הכרטיס החדש למיועד/ת. צד שלישי (לא המיועד/ת ולא הורה)
 * מסביר גם למה הוא מנהל את הכרטיס, כמו בטופס הכרטיס.
 */
export function RelationFields({
  idPrefix,
  value,
  onChange,
  disabled,
  subject = "you",
}: {
  idPrefix: string;
  value: RelationFormValues;
  onChange: (next: RelationFormValues) => void;
  disabled?: boolean;
  /** "you" - המקבל ממלא על עצמו. "recipient" - מנהל מערכת ממלא על המקבל */
  subject?: "you" | "recipient";
}) {
  const isThirdParty =
    value.relationType !== "" && isThirdPartyRelation(value.relationType);
  const update = (patch: Partial<RelationFormValues>) =>
    onChange({ ...value, ...patch });

  return (
    <div className="space-y-4">
      <Field>
        <FieldLabel htmlFor={`${idPrefix}-relation`}>
          {subject === "you"
            ? "מה הקשר שלך למיועד/ת?"
            : "מה הקשר של המקבל למיועד/ת?"}
        </FieldLabel>
        <NativeSelect
          id={`${idPrefix}-relation`}
          value={value.relationType}
          disabled={disabled}
          required
          onChange={(event) =>
            update({
              relationType: event.target.value as TransferRelationType | "",
            })
          }
        >
          <NativeSelectOption value="" disabled>
            בחירה
          </NativeSelectOption>
          {TRANSFER_RELATION_TYPES.map((type) => (
            <NativeSelectOption key={type} value={type}>
              {subject === "recipient" && type === "self"
                ? "המיועד/ת עצמו/ה"
                : TRANSFER_RELATION_LABELS[type]}
            </NativeSelectOption>
          ))}
        </NativeSelect>
      </Field>

      {value.relationType === "other" && (
        <Field>
          <FieldLabel htmlFor={`${idPrefix}-relation-other`}>
            פירוט הקשר
          </FieldLabel>
          <Input
            id={`${idPrefix}-relation-other`}
            value={value.relationOther}
            maxLength={RELATION_OTHER_MAX_LENGTH}
            disabled={disabled}
            onChange={(event) => update({ relationOther: event.target.value })}
          />
        </Field>
      )}

      {isThirdParty && (
        <>
          <Field>
            <FieldLabel htmlFor={`${idPrefix}-fill-reason`}>
              למה הכרטיס ינוהל על ידי צד שלישי ולא על ידי המיועד/ת או ההורים?
            </FieldLabel>
            <Textarea
              id={`${idPrefix}-fill-reason`}
              value={value.fillReason}
              maxLength={FILL_REASON_MAX_LENGTH}
              rows={3}
              disabled={disabled}
              onChange={(event) => update({ fillReason: event.target.value })}
            />
            <FieldDescription>
              מוצג להנהלת המערכת בלבד. כרטיס שמנוהל ע״י צד שלישי מוצג לשדכנים
              במידע בסיסי עד אישור ההנהלה.
            </FieldDescription>
          </Field>
          <fieldset className="space-y-2" disabled={disabled}>
            <legend className="text-body-sm font-medium">
              {subject === "you"
                ? "האם את/ה מכיר/ה היטב את המיועד/ת?"
                : "האם המקבל מכיר היטב את המיועד/ת?"}
            </legend>
            <div className="flex gap-4">
              {[
                { label: "כן", val: true },
                { label: "לא", val: false },
              ].map((option) => (
                <label
                  key={option.label}
                  className="flex items-center gap-2 text-body-sm"
                >
                  <input
                    type="radio"
                    name={`${idPrefix}-knows-well`}
                    checked={value.knowsWell === option.val}
                    onChange={() => update({ knowsWell: option.val })}
                  />
                  {option.label}
                </label>
              ))}
            </div>
          </fieldset>
        </>
      )}
    </div>
  );
}

/** הערכים לשליחה לשרת. null כשלא נבחר קשר */
export function relationPayload(value: RelationFormValues) {
  if (value.relationType === "") return null;
  return {
    relationType: value.relationType,
    relationOther: value.relationOther,
    fillReason: value.fillReason,
    knowsWell: value.knowsWell,
  };
}
