import type { Route } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { unstable_noStore as noStore } from "next/cache";

import { Box, Page, PageHeader } from "@/components/layout";
import {
  DataTable,
  DataTableSkeleton,
  type DataTableColumn,
} from "@/components/data-table";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from "@/components/ui/empty";
import { AdminTransferActions } from "@/features/card-transfers/components/admin-transfer-actions";
import {
  CARD_TRANSFER_KIND_LABELS,
  CARD_TRANSFER_STATUS_LABELS,
  relationDisplayLabel,
  type CardTransferStatus,
} from "@/features/card-transfers/lib/card-transfer-model";
import {
  CARD_TRANSFER_COLUMNS,
  loadUserSummary,
  type CardTransferRow,
  type UserSummary,
} from "@/features/card-transfers/lib/card-transfer-server";
import { createAdminClient } from "@/lib/supabase/admin";

// ההרשאה נאכפת ב-app/app/admin/layout.tsx (מנהלים בלבד). הטבלה עצמה סגורה
// למשתמשים, ולכן הקריאה כאן ב-service role.

const TITLE = "העברות ניהול כרטיס";
const DESCRIPTION =
  "בקשות להעביר כרטיס למנהל אחר (למשל מהמיועד/ת להורה, או בין הורים). כל העברה דורשת את אישור ההנהלה.";

type TabKey = "pending" | "in_progress" | "completed" | "closed";

const TABS: { key: TabKey; label: string; statuses: CardTransferStatus[] }[] = [
  {
    key: "pending",
    label: "ממתינות להנהלה",
    statuses: ["awaiting_admin", "awaiting_admin_match"],
  },
  {
    key: "in_progress",
    label: "ממתינות לצד השני",
    statuses: ["awaiting_recipient", "awaiting_owner"],
  },
  { key: "completed", label: "הועברו", statuses: ["completed"] },
  { key: "closed", label: "נדחו או בוטלו", statuses: ["rejected", "cancelled"] },
];

const CLOSED_LIMIT = 200;
const FALLBACK_ROW_COUNT = 4;

type SearchParams = Promise<{ status?: string | string[] }>;

function parseTab(value: string | string[] | undefined) {
  const raw = Array.isArray(value) ? value[0] : value;
  return TABS.find((tab) => tab.key === raw) ?? TABS[0];
}

type TransferListRow = CardTransferRow & {
  student: { first_name: string; last_name: string } | null;
  from: UserSummary | null;
  to: UserSummary | null;
};

function formatDate(value: string | null): string {
  if (!value) return "-";
  return new Intl.DateTimeFormat("he-IL", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(value));
}

function Person({ user, empty }: { user: UserSummary | null; empty: string }) {
  if (!user) return <span className="text-muted-foreground">{empty}</span>;
  return (
    <>
      <span className="font-medium">{user.name}</span>
      {user.email && (
        <span className="block text-caption wrap-anywhere text-muted-foreground">
          {user.email}
        </span>
      )}
      {user.phone && (
        <span
          dir="ltr"
          className="block text-caption text-muted-foreground"
        >
          {user.phone}
        </span>
      )}
    </>
  );
}

const CANDIDATE_LABELS: Record<string, string> = {
  firstName: "שם פרטי",
  lastName: "שם משפחה",
  phone: "טלפון",
  city: "עיר",
  birthYear: "שנת לידה",
};

function RequestedCandidate({ row }: { row: TransferListRow }) {
  const candidate = row.requested_candidate;
  if (!candidate) return null;
  const entries = Object.entries(CANDIDATE_LABELS).filter(
    ([key]) => candidate[key]?.trim(),
  );
  return (
    <dl className="mt-1 text-caption text-muted-foreground">
      {entries.map(([key, label]) => (
        <div key={key}>
          <dt className="inline">{label}: </dt>
          <dd className="inline">{candidate[key]}</dd>
        </div>
      ))}
    </dl>
  );
}

const COLUMNS: DataTableColumn<TransferListRow>[] = [
  {
    key: "card",
    header: "כרטיס",
    mobile: "title",
    cell: (row) => (
      <>
        {row.student && row.student_id ? (
          <Link
            href={`/app/students/${row.student_id}` as Route}
            className="font-medium underline-offset-2 hover:underline"
          >
            {row.student.first_name} {row.student.last_name}
          </Link>
        ) : (
          <span className="font-medium">
            {row.student_id ? "כרטיס לא נמצא" : "טרם אותר"}
          </span>
        )}
        <span className="block text-caption text-muted-foreground">
          {CARD_TRANSFER_KIND_LABELS[row.kind]}
        </span>
        {!row.student_id && <RequestedCandidate row={row} />}
      </>
    ),
  },
  {
    key: "from",
    header: "מנהל נוכחי",
    cell: (row) => (
      <Person user={row.from} empty={row.student_id ? "-" : "טרם אותר"} />
    ),
  },
  {
    key: "to",
    header: "מנהל חדש",
    size: "grow",
    cell: (row) => (
      <>
        <Person user={row.to} empty="טרם אישר את ההזמנה" />
        {row.relation_type && (
          <span className="mt-1 block text-caption">
            קשר: {relationDisplayLabel(row.relation_type, row.relation_other)}
            {row.knows_well !== null &&
              ` · ${row.knows_well ? "מכיר/ה היטב" : "לא מכיר/ה היטב"}`}
          </span>
        )}
        {row.fill_reason && (
          <span className="block text-caption text-muted-foreground">
            סיבה: {row.fill_reason}
          </span>
        )}
      </>
    ),
  },
  {
    key: "note",
    header: "הערה",
    size: "grow",
    className: "text-muted-foreground",
    cell: (row) => (
      <>
        {row.note || "-"}
        {row.rejection_reason && (
          <span className="block text-caption text-destructive">
            סיבת דחייה: {row.rejection_reason}
          </span>
        )}
      </>
    ),
  },
  {
    key: "date",
    header: "תאריך",
    className: "text-muted-foreground",
    cell: (row) => (
      <>
        {formatDate(row.created_at)}
        {row.completed_at && (
          <span className="block text-caption">
            הועבר: {formatDate(row.completed_at)}
          </span>
        )}
      </>
    ),
  },
  {
    key: "actions",
    header: <span className="sr-only">פעולות</span>,
    size: "min",
    mobile: "actions",
    cell: (row) =>
      row.status === "awaiting_admin" ||
      row.status === "awaiting_admin_match" ||
      row.status === "awaiting_owner" ||
      row.status === "awaiting_recipient" ? (
        <span className="flex flex-col items-end gap-1">
          {(row.status === "awaiting_owner" ||
            row.status === "awaiting_recipient") && (
            <Badge variant="outline">
              {CARD_TRANSFER_STATUS_LABELS[row.status]}
            </Badge>
          )}
          <AdminTransferActions transferId={row.id} status={row.status} />
        </span>
      ) : (
        <Badge variant={row.status === "completed" ? "default" : "outline"}>
          {CARD_TRANSFER_STATUS_LABELS[row.status]}
        </Badge>
      ),
  },
];

async function loadTransfers(
  statuses: CardTransferStatus[],
  isOpen: boolean,
): Promise<TransferListRow[]> {
  const admin = createAdminClient();
  const { data, error } = await admin
    .from("card_transfers")
    .select(CARD_TRANSFER_COLUMNS)
    .in("status", statuses)
    .order("created_at", { ascending: !isOpen ? false : true })
    .limit(isOpen ? 1000 : CLOSED_LIMIT);
  if (error) {
    console.error("[admin/card-transfers]", error);
    throw new Error(error.message);
  }
  const rows = (data ?? []) as CardTransferRow[];
  if (rows.length === 0) return [];

  const studentIds = Array.from(
    new Set(rows.map((row) => row.student_id).filter((id): id is string => !!id)),
  );
  const userIds = Array.from(
    new Set(
      rows
        .flatMap((row) => [row.from_user_id, row.to_user_id])
        .filter((id): id is string => !!id),
    ),
  );

  const [{ data: students }, users] = await Promise.all([
    studentIds.length
      ? admin
          .from("students")
          .select("id, first_name, last_name")
          .in("id", studentIds)
      : Promise.resolve({ data: [] as { id: string; first_name: string; last_name: string }[] }),
    Promise.all(userIds.map((id) => loadUserSummary(admin, id))),
  ]);

  const studentById = new Map(
    (students ?? []).map((student) => [student.id, student]),
  );
  const userById = new Map(
    users
      .filter((user): user is UserSummary => !!user)
      .map((user) => [user.id, user]),
  );

  return rows.map((row) => ({
    ...row,
    student: row.student_id ? (studentById.get(row.student_id) ?? null) : null,
    from: row.from_user_id ? (userById.get(row.from_user_id) ?? null) : null,
    to: row.to_user_id ? (userById.get(row.to_user_id) ?? null) : null,
  }));
}

async function CardTransfersContent({
  searchParams,
}: {
  searchParams: SearchParams;
}) {
  noStore();
  const tab = parseTab((await searchParams).status);
  const isOpen = tab.key === "pending" || tab.key === "in_progress";
  const rows = await loadTransfers(tab.statuses, isOpen);

  return (
    <Page>
      <PageHeader title={TITLE} count={rows.length} description={DESCRIPTION} />
      <nav aria-label="סטטוס ההעברות" className="flex flex-wrap gap-2">
        {TABS.map((item) => (
          <Button
            key={item.key}
            asChild
            size="sm"
            variant={item.key === tab.key ? "default" : "outline"}
          >
            <Link
              href={
                (item.key === "pending"
                  ? "/app/admin/card-transfers"
                  : `/app/admin/card-transfers?status=${item.key}`) as Route
              }
              aria-current={item.key === tab.key ? "page" : undefined}
              data-testid={`card-transfers-tab-${item.key}`}
            >
              {item.label}
            </Link>
          </Button>
        ))}
      </nav>
      <Box className="space-y-4">
        {tab.key === "pending" && (
          <p className="text-body-sm text-muted-foreground">
            בקשה שהכרטיס שלה טרם אותר: מצאו את הכרטיס לפי הפרטים ושייכו אותו.
            אחרי השיוך מנהל הכרטיס הנוכחי יתבקש לאשר, וההעברה תתבצע מיד עם
            אישורו. להעברה ישירה ע״י ההנהלה, פתחו את הכרטיס עצמו.
          </p>
        )}
        <DataTable
          surface={false}
          caption={`${TITLE} - ${tab.label}`}
          columns={COLUMNS}
          rows={rows}
          getRowKey={(row) => row.id}
          emptyState={
            <Empty size="compact" surface={false}>
              <EmptyHeader>
                <EmptyTitle>אין העברות להצגה</EmptyTitle>
                <EmptyDescription>
                  בקשה חדשה תופיע כאן ותישלח אליכם גם כהתראה
                </EmptyDescription>
              </EmptyHeader>
            </Empty>
          }
        />
      </Box>
    </Page>
  );
}

export default function CardTransfersAdminPage({
  searchParams,
}: {
  searchParams: SearchParams;
}) {
  return (
    <Suspense
      fallback={
        <Page>
          <PageHeader title={TITLE} description={DESCRIPTION} />
          <Box>
            <DataTableSkeleton
              surface={false}
              rows={FALLBACK_ROW_COUNT}
              columns={5}
            />
          </Box>
        </Page>
      }
    >
      <CardTransfersContent searchParams={searchParams} />
    </Suspense>
  );
}
