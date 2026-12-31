-- עדכונים חיים דרך Broadcast במקום Postgres Changes.
--
-- Postgres Changes סורק את יומן השינויים של המסד כל הזמן שיש משתמש מחובר,
-- ובודק הרשאות לכל אירוע מול כל מנוי. כאן טריגר שולח הודעה רק למי שהיא
-- מיועדת לו, בערוץ פרטי אחד לכל משתמש: user:<user_id>.
--
-- סדר פריסה: המיגרציה עולה לפני הקוד. היא רק מוסיפה, והקוד הקיים ממשיך
-- לעבוד. הטבלאות נשארות ב-supabase_realtime עבור לשוניות שנטענו לפני הפריסה.

-- כל משתמש מאזין לערוץ שלו בלבד. אין מדיניות INSERT, ולכן לקוח אינו יכול
-- לשלוח הודעות בערוץ הזה.
DROP POLICY IF EXISTS "user_topic_receive_own" ON realtime.messages;
CREATE POLICY "user_topic_receive_own"
  ON realtime.messages
  FOR SELECT
  TO authenticated
  USING (
    realtime.messages.extension = 'broadcast'
    AND (SELECT realtime.topic()) = 'user:' || (SELECT auth.uid())::text
  );

-- הודעת צ'אט חדשה או ערוכה. תנאי הנראות זהים ל-messages_select_participants:
-- מי שמחק או הסתיר את השיחה לא מקבל את תוכן ההודעה.
CREATE OR REPLACE FUNCTION public.broadcast_chat_message()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  PERFORM realtime.send(
    jsonb_build_object('operation', TG_OP, 'message', to_jsonb(NEW)),
    'chat_message',
    'user:' || p.user_id::text,
    true
  )
  FROM public.chat_room_participants p
  WHERE p.room_id = NEW.room_id
    AND p.hidden_at IS NULL
    AND (p.deleted_before IS NULL OR NEW.created_at > p.deleted_before);
  RETURN NULL;
END;
$$;

-- שינוי בשורה שלי בשיחה (סימון קריאה, מחיקה), כדי לעדכן מכשירים אחרים שלי
CREATE OR REPLACE FUNCTION public.broadcast_chat_participant()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  PERFORM realtime.send(
    jsonb_build_object('room_id', NEW.room_id),
    'chat_participant',
    'user:' || NEW.user_id::text,
    true
  );
  RETURN NULL;
END;
$$;

CREATE OR REPLACE FUNCTION public.broadcast_notification()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  PERFORM realtime.send(
    jsonb_build_object('notification', to_jsonb(NEW)),
    'notification',
    'user:' || NEW.user_id::text,
    true
  );
  RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION public.broadcast_chat_message() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.broadcast_chat_participant() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.broadcast_notification() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_broadcast_chat_message ON public.chat_messages;
CREATE TRIGGER trg_broadcast_chat_message
  AFTER INSERT OR UPDATE ON public.chat_messages
  FOR EACH ROW EXECUTE FUNCTION public.broadcast_chat_message();

DROP TRIGGER IF EXISTS trg_broadcast_chat_participant ON public.chat_room_participants;
CREATE TRIGGER trg_broadcast_chat_participant
  AFTER UPDATE ON public.chat_room_participants
  FOR EACH ROW
  WHEN (OLD.* IS DISTINCT FROM NEW.*)
  EXECUTE FUNCTION public.broadcast_chat_participant();

DROP TRIGGER IF EXISTS trg_broadcast_notification ON public.notifications;
CREATE TRIGGER trg_broadcast_notification
  AFTER INSERT ON public.notifications
  FOR EACH ROW EXECUTE FUNCTION public.broadcast_notification();
