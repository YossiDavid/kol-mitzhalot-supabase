"use client";

import Link from "next/link";
import { MessagesSquare } from "lucide-react";

import { Button } from "@/components/ui/button";
import { UnreadRoomDot } from "@/features/chats/components/unread-room-dot";
import { useUnreadChats } from "@/features/chats/lib/unread-chats-context";
import {
  PROPOSAL_THREAD_ANCHOR,
  proposalThreadAnchor,
} from "@/features/shidduchim/lib/proposal-thread-anchor";

/**
 * "לשיחה על ההצעה": קישור בשורת ההצעה ברשימות, עם נקודה כשיש בשרשור הודעה
 * שלא נקראה. פותח את ההצעה כשהשרשור בתצוגה (עוגן ב-hash). המידע מגיע
 * מהשאילתה המשותפת של השיחות שלא נקראו, בלי שאילתה לכל כרטיס.
 */
export default function ProposalThreadLink({
  shidduchId,
}: {
  shidduchId: string;
}) {
  const { unreadProposalThreads } = useUnreadChats();
  const unreadUserId = unreadProposalThreads.get(shidduchId);
  const anchor = unreadUserId
    ? proposalThreadAnchor(unreadUserId)
    : PROPOSAL_THREAD_ANCHOR;

  return (
    <Button asChild variant="outline" size="sm" className="relative">
      <Link
        href={`/app/shidduchim/${shidduchId}#${anchor}`}
        data-unread={unreadUserId ? "true" : undefined}
        aria-label={
          unreadUserId ? "לשיחה על ההצעה, הודעה שלא נקראה" : "לשיחה על ההצעה"
        }
      >
        <MessagesSquare aria-hidden="true" />
        לשיחה על ההצעה
        {unreadUserId && <UnreadRoomDot />}
      </Link>
    </Button>
  );
}
