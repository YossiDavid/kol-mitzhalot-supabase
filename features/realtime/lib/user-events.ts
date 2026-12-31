"use client";

import * as React from "react";
import type { RealtimeChannel } from "@supabase/supabase-js";

import type { Message } from "@/app/app/chats/types";
import { createClient } from "@/lib/supabase/client";

/** הרכיב האחרון ירד: ממתינים רגע לפני הסגירה, כי במעבר דף עולה מיד אחר */
const CLOSE_DELAY_MS = 1_000;
/** אין סשן כרגע (למשל רענון שנכשל בתקלה): בודקים שוב אחרי הזמן הזה */
const NO_SESSION_RETRY_MS = 30_000;

export type ChatMessageEvent = {
  operation: "INSERT" | "UPDATE";
  message: Message;
};

export type UserEventHandlers = {
  onChatMessage?: (event: ChatMessageEvent) => void;
  /** השורה שלי בשיחה השתנתה (למשל סימון קריאה ממכשיר אחר) */
  onChatParticipant?: () => void;
  onNotification?: (notification: Record<string, unknown>) => void;
  /**
   * הערוץ מחובר. isRecovery: החיבור נפל קודם, וייתכן שאירועים הוחמצו - צריך
   * לטעון מחדש.
   */
  onConnected?: (isRecovery: boolean) => void;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function parseChatMessage(payload: unknown): ChatMessageEvent | null {
  if (!isRecord(payload) || !isRecord(payload.message)) return null;
  const { operation, message } = payload;
  if (operation !== "INSERT" && operation !== "UPDATE") return null;
  if (
    typeof message.message_id !== "string" ||
    typeof message.room_id !== "string"
  ) {
    return null;
  }
  return { operation, message: message as unknown as Message };
}

/** ערוץ פרטי אחד למשתמש, משותף לכל הרכיבים בלשונית */
class UserEventsHub {
  private readonly supabase = createClient();
  private readonly listeners = new Set<UserEventHandlers>();
  private channel: RealtimeChannel | null = null;
  private isOpening = false;
  private hasFailed = false;
  private hasConnected = false;
  private closing: Promise<unknown> = Promise.resolve();
  private closeTimer: ReturnType<typeof setTimeout> | null = null;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(private readonly userId: string) {}

  add(handlers: UserEventHandlers): () => void {
    this.listeners.add(handlers);
    if (this.closeTimer) clearTimeout(this.closeTimer);
    this.closeTimer = null;
    void this.open();

    return () => {
      this.listeners.delete(handlers);
      if (this.listeners.size > 0) return;
      this.closeTimer = setTimeout(() => this.close(), CLOSE_DELAY_MS);
    };
  }

  private emit(notify: (handlers: UserEventHandlers) => void) {
    [...this.listeners].forEach(notify);
  }

  private async open() {
    if (this.channel || this.isOpening) return;
    this.isOpening = true;
    try {
      await this.closing;
      // ערוץ פרטי נדחה בלי משתמש מחובר, והספרייה הייתה מנסה שוב בלי סוף
      const { data } = await this.supabase.auth.getSession();
      if (this.listeners.size === 0) return;
      if (!data.session) {
        this.hasFailed = true;
        this.scheduleRetry();
        return;
      }
      await this.supabase.realtime.setAuth();
      if (this.listeners.size === 0) return;
      this.channel = this.createChannel();
    } catch (error) {
      console.error("[realtime] open failed", error);
      this.hasFailed = true;
      this.scheduleRetry();
    } finally {
      this.isOpening = false;
    }
  }

  private scheduleRetry() {
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      if (this.listeners.size > 0) void this.open();
    }, NO_SESSION_RETRY_MS);
  }

  private createChannel(): RealtimeChannel {
    return this.supabase
      .channel(`user:${this.userId}`, { config: { private: true } })
      .on("broadcast", { event: "chat_message" }, ({ payload }) => {
        const event = parseChatMessage(payload);
        if (event) this.emit((handlers) => handlers.onChatMessage?.(event));
      })
      .on("broadcast", { event: "chat_participant" }, () =>
        this.emit((handlers) => handlers.onChatParticipant?.()),
      )
      .on("broadcast", { event: "notification" }, ({ payload }) => {
        if (!isRecord(payload) || !isRecord(payload.notification)) return;
        const { notification } = payload;
        this.emit((handlers) => handlers.onNotification?.(notification));
      })
      .subscribe((status) => {
        if (status !== "SUBSCRIBED") {
          this.hasFailed = true;
          return;
        }
        const isRecovery = this.hasFailed || this.hasConnected;
        this.hasFailed = false;
        this.hasConnected = true;
        this.emit((handlers) => handlers.onConnected?.(isRecovery));
      });
  }

  private close() {
    this.closeTimer = null;
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.retryTimer = null;
    const { channel } = this;
    this.channel = null;
    if (channel) this.closing = this.supabase.removeChannel(channel);
  }
}

const hubs = new Map<string, UserEventsHub>();

function getHub(userId: string): UserEventsHub {
  const existing = hubs.get(userId);
  if (existing) return existing;
  const hub = new UserEventsHub(userId);
  hubs.set(userId, hub);
  return hub;
}

/**
 * האזנה לעדכונים החיים של המשתמש. כל הרכיבים חולקים חיבור אחד. handlers יכול
 * להתחלף בכל רינדור בלי לפתוח את הערוץ מחדש.
 */
export function useUserEvents(
  userId: string | null,
  handlers: UserEventHandlers,
) {
  const handlersRef = React.useRef(handlers);
  React.useEffect(() => {
    handlersRef.current = handlers;
  });

  React.useEffect(() => {
    if (!userId) return;
    return getHub(userId).add({
      onChatMessage: (event) => handlersRef.current.onChatMessage?.(event),
      onChatParticipant: () => handlersRef.current.onChatParticipant?.(),
      onNotification: (item) => handlersRef.current.onNotification?.(item),
      onConnected: (isRecovery) =>
        handlersRef.current.onConnected?.(isRecovery),
    });
  }, [userId]);
}
