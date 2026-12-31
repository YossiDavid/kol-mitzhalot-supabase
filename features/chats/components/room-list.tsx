"use client";

import * as React from "react";
import { usePathname } from "next/navigation";
import { toast } from "sonner";

import { Input } from "@/components/ui/input";
import { ScrollArea } from "@/components/ui/scroll-area";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useUserEvents } from "@/features/realtime/lib/user-events";
import { createClient } from "@/lib/supabase/client";
import type { Room } from "@/app/app/chats/types";
import {
  getAvatarUrl,
  getDisplayName,
  type UserMetadata,
} from "../lib/user-display";
import {
  byLastAtDesc,
  groupRoomsByPerson,
  isPlainGeneralGroup,
} from "../lib/group-rooms";
import {
  ROOM_FILTER_LABELS,
  ROOM_FILTERS,
  filterRooms,
  type RoomFilter,
} from "../lib/filter-rooms";
import {
  LAST_MESSAGE_EMBED,
  fetchUsersMetadata,
  firstEmbedded,
  selectMyRooms,
} from "../lib/my-rooms";
import { parseRoomContext } from "../lib/room-context";
import { useUnreadChats } from "../lib/unread-chats-context";
import { ChatEmptyState } from "./chat-empty-state";
import { PersonGroup } from "./person-group";
import { RoomRow, RoomRowSkeleton } from "./room-row";

const SKELETON_ROWS = 6;

export function RoomList() {
  const supabase = React.useMemo(() => createClient(), []);
  const pathname = usePathname();
  // אותו מקור כמו התג בניווט — ערוץ realtime אחד לשניהם
  const { unreadRoomIds } = useUnreadChats();

  const [rooms, setRooms] = React.useState<Room[]>([]);
  const [loading, setLoading] = React.useState(true);
  // גדל אחרי שהחיבור החי נפל וחזר, כדי להשלים מה שהוחמץ
  const [reloadKey, setReloadKey] = React.useState(0);
  const [currentUserId, setCurrentUserId] = React.useState<string | null>(null);

  // Fetch user + rooms in a single pass — no extra render cycle waterfall
  React.useEffect(() => {
    let isMounted = true;

    async function init() {
      const { data: authData } = await supabase.auth.getUser();
      const uid = authData.user?.id ?? null;
      if (!isMounted) return;
      if (!uid) {
        setLoading(false);
        return;
      }
      setCurrentUserId(uid);

      try {
        // ההודעה האחרונה מגיעה עם החדר (במקום שאילתה לכל שיחה)
        const { data: roomsData, error: roomsError } = await selectMyRooms(
          supabase,
          uid,
          `*, ${LAST_MESSAGE_EMBED}`,
        );

        if (roomsError) {
          toast.error("שגיאה בטעינת הצ'אטים");
          return;
        }

        const rows = roomsData ?? [];
        const otherUserIds = rows.map((room) =>
          room.user_a === uid ? room.user_b : room.user_a,
        );
        // שם הצד השני בכל השיחות בקריאה אחת (במקום קריאה לכל שיחה)
        const { byId: metadataById } = await fetchUsersMetadata<UserMetadata>(
          supabase,
          otherUserIds,
        );

        const roomsWithDetails: Room[] = rows.map((room) => {
          const otherUserId = room.user_a === uid ? room.user_b : room.user_a;
          const userData = metadataById.get(otherUserId) ?? null;
          const otherUserName = getDisplayName(userData);
          const lastMsg = firstEmbedded(room.last_message);
          const context = parseRoomContext(room);

          return {
            room_id: room.room_id,
            title: otherUserName,
            lastMessage: lastMsg?.content ?? null,
            lastAt: lastMsg?.created_at ?? null,
            avatarUrl: getAvatarUrl(userData),
            other_user_id: otherUserId,
            other_user_name: otherUserName,
            contextKind: context.kind,
            studentId: context.studentId,
            shidduchId: context.shidduchId,
            contextLabel: context.label,
          };
        });

        if (isMounted) setRooms(roomsWithDetails);
      } finally {
        if (isMounted) setLoading(false);
      }
    }

    void init();
    return () => {
      isMounted = false;
    };
  }, [supabase, reloadKey]);

  useUserEvents(currentUserId, {
    onChatMessage: ({ operation, message }) => {
      if (operation !== "INSERT") return;
      // מיון לפי זמן ההודעה האחרונה בפועל, כדי ששיחה שקיבלה הודעה תעלה לראש
      setRooms((prev) =>
        prev
          .map((room) =>
            room.room_id === message.room_id
              ? {
                  ...room,
                  lastMessage: message.content,
                  lastAt: message.created_at,
                }
              : room,
          )
          // sort על המערך החדש של map; toSorted אינו קיים בכרום 109
          .sort(byLastAtDesc),
      );
    },
    onConnected: (isRecovery) => {
      if (isRecovery) setReloadKey((key) => key + 1);
    },
  });

  const [query, setQuery] = React.useState("");
  const [filter, setFilter] = React.useState<RoomFilter>("all");
  const allGroupsCount = React.useMemo(
    () => groupRoomsByPerson(rooms).length,
    [rooms],
  );
  const groups = React.useMemo(
    () =>
      groupRoomsByPerson(filterRooms(rooms, { query, filter, unreadRoomIds })),
    [rooms, query, filter, unreadRoomIds],
  );

  const activeRoomId = pathname.startsWith("/app/chats/")
    ? pathname.slice("/app/chats/".length)
    : null;

  return (
    <aside aria-label="רשימת הצ'אטים" className="flex h-full min-h-0 flex-col">
      <div className="flex h-16 shrink-0 items-center gap-2 border-b border-border px-4">
        <h1 className="text-subtitle font-bold text-foreground">צ'אטים</h1>
        {!loading && allGroupsCount > 0 && (
          <span className="rounded-full bg-primary-muted px-2 py-0.5 text-caption font-semibold text-primary tabular-nums">
            {allGroupsCount}
            <span className="sr-only"> שיחות</span>
          </span>
        )}
      </div>

      {!loading && rooms.length > 0 && (
        <div className="flex shrink-0 flex-col gap-2 border-b border-border p-2">
          <Input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="חיפוש לפי שם, כרטיס או הודעה"
            aria-label="חיפוש בצ'אטים"
          />
          <ToggleGroup
            type="single"
            variant="outline"
            size="sm"
            value={filter}
            onValueChange={(next) => {
              // לחיצה על הסינון הפעיל מחזירה ל"הכל" במקום להשאיר בלי בחירה
              setFilter(
                (ROOM_FILTERS as readonly string[]).includes(next)
                  ? (next as RoomFilter)
                  : "all",
              );
            }}
            aria-label="סינון הצ'אטים"
            className="w-full"
          >
            {ROOM_FILTERS.map((value) => (
              <ToggleGroupItem key={value} value={value} className="flex-1">
                {ROOM_FILTER_LABELS[value]}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        </div>
      )}

      {/* Radix עוטף את התוכן ב-div עם display:table, שמתרחב לרוחב התוכן
          ולא נעצר ברוחב החלונית. בלי הביטול הזה שורה עם הודעה ארוכה גולשת
          החוצה במקום להיחתך ב-truncate, והסימון שבסופה יוצא מהמסך. */}
      <ScrollArea className="min-h-0 flex-1 [&>[data-slot=scroll-area-viewport]>div]:!block">
        {loading ? (
          <div
            role="status"
            aria-label="טוען צ'אטים"
            className="flex flex-col gap-1 p-2"
          >
            {Array.from({ length: SKELETON_ROWS }, (_, i) => (
              <RoomRowSkeleton key={i} />
            ))}
          </div>
        ) : rooms.length === 0 ? (
          <ChatEmptyState variant="no-rooms" className="py-14" />
        ) : groups.length === 0 ? (
          <ChatEmptyState variant="no-matches" className="py-14" />
        ) : (
          <ul className="flex flex-col gap-1 p-2">
            {groups.map((group) => (
              <li key={group.otherUserId}>
                {isPlainGeneralGroup(group) ? (
                  <RoomRow
                    room={group.rooms[0]}
                    isActive={group.rooms[0].room_id === activeRoomId}
                    isUnread={unreadRoomIds.has(group.rooms[0].room_id)}
                  />
                ) : (
                  <PersonGroup
                    group={group}
                    activeRoomId={activeRoomId}
                    unreadRoomIds={unreadRoomIds}
                  />
                )}
              </li>
            ))}
          </ul>
        )}
      </ScrollArea>
    </aside>
  );
}
