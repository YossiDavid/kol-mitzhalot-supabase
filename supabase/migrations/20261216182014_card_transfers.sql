-- העברת ניהול של כרטיס מיועד ממשתמש אחד לאחר.
--
-- לכרטיס יש מנהל אחד (students.user_id), וכל ההרשאות (RLS, תמונות, קבצים,
-- הצעות, מיילים) נגזרות ממנו. ההעברה מחליפה אותו, והמנהל הקודם מאבד כל גישה.
-- שיחות הצ'אט שלו נשארות אצלו (הן בין משתמשים, לא שייכות לכרטיס).
--
-- שלושה מסלולים, וכולם עוברים אישור של שני הצדדים ושל מנהל מערכת:
--   invite  - המנהל הנוכחי יוצר קישור הזמנה -> המקבל מאשר -> מנהל מערכת מאשר.
--   request - משתמש (למשל הורה) מבקש ניהול של כרטיס קיים -> מנהל מערכת מאתר
--             את הכרטיס ומאשר -> המנהל הנוכחי מאשר.
--   admin   - מנהל מערכת מעביר ישירות (בעלים לא זמין / מחלוקת). ההסכמה של
--             הצדדים נבדקת מחוץ למערכת.
--
-- כל הכתיבה והקריאה עוברות בנתיבי שרת ב-service role: לטבלה אין מדיניות RLS
-- למשתמשים, ולכן אין לה גישה ישירה מהדפדפן.

-- ── 1. הטבלה ────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.card_transfers (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind                  text NOT NULL CHECK (kind IN ('invite', 'request', 'admin')),
  status                text NOT NULL CHECK (status IN (
                          'awaiting_recipient',   -- invite: הקישור נשלח, המקבל עוד לא אישר
                          'awaiting_admin_match', -- request: מנהל מערכת צריך לאתר את הכרטיס
                          'awaiting_owner',       -- request: המנהל הנוכחי צריך לאשר
                          'awaiting_admin',       -- invite: המקבל אישר, מנהל מערכת צריך לאשר
                          'completed',
                          'rejected',
                          'cancelled'
                        )),
  -- NULL רק בבקשה (request) לפני שמנהל מערכת איתר את הכרטיס
  student_id            uuid REFERENCES public.students(id) ON DELETE CASCADE,
  -- המנהל של הכרטיס כשההעברה נקבעה. ההעברה מתבצעת רק אם הוא עדיין המנהל
  from_user_id          uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  -- המקבל. NULL בהזמנה עד שמישהו פותח את הקישור ומאשר
  to_user_id            uuid REFERENCES auth.users(id) ON DELETE CASCADE,
  created_by            uuid REFERENCES auth.users(id) ON DELETE SET NULL,

  -- invite: hash (sha256, hex) של הטוקן שבקישור. הטוקן עצמו לא נשמר
  token_hash            text UNIQUE,
  expires_at            timestamptz,

  -- הקשר של המקבל למיועד/ת, כפי שהמקבל הצהיר. קובע את card_for ואת author_info
  relation_type         text CHECK (relation_type IS NULL OR relation_type IN (
                          'self', 'father', 'mother', 'shadchan', 'relative',
                          'friend', 'staff', 'other'
                        )),
  relation_other        text CHECK (relation_other IS NULL OR char_length(relation_other) <= 100),
  -- צד שלישי: למה הוא מנהל את הכרטיס ולא המיועד/ת או ההורים
  fill_reason           text CHECK (fill_reason IS NULL OR char_length(fill_reason) <= 500),
  knows_well            boolean,

  -- request: הפרטים שהמבקש מסר כדי שמנהל המערכת יאתר את הכרטיס
  requested_candidate   jsonb,
  -- הודעה חופשית מהמבקש / מהמקבל
  note                  text CHECK (note IS NULL OR char_length(note) <= 1000),

  recipient_accepted_at timestamptz,
  owner_approved_at     timestamptz,
  admin_decided_at      timestamptz,
  admin_decided_by      uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  rejection_reason      text CHECK (rejection_reason IS NULL OR char_length(rejection_reason) <= 500),
  completed_at          timestamptz,
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT card_transfers_student_required
    CHECK (student_id IS NOT NULL OR status IN ('awaiting_admin_match', 'rejected', 'cancelled')),
  CONSTRAINT card_transfers_invite_token
    CHECK (kind <> 'invite' OR token_hash IS NOT NULL)
);

COMMENT ON TABLE public.card_transfers IS
  'העברות ניהול של כרטיסי מיועדים (students.user_id). גישה רק מנתיבי שרת ב-service role.';

-- העברה פתוחה אחת לכל כרטיס
CREATE UNIQUE INDEX IF NOT EXISTS card_transfers_one_open_per_student
  ON public.card_transfers (student_id)
  WHERE student_id IS NOT NULL
    AND status IN ('awaiting_recipient', 'awaiting_owner', 'awaiting_admin');

CREATE INDEX IF NOT EXISTS card_transfers_status_idx
  ON public.card_transfers (status, created_at DESC);
CREATE INDEX IF NOT EXISTS card_transfers_created_by_idx
  ON public.card_transfers (created_by);
CREATE INDEX IF NOT EXISTS card_transfers_to_user_idx
  ON public.card_transfers (to_user_id);

ALTER TABLE public.card_transfers ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.card_transfers FROM anon, authenticated;
GRANT ALL ON TABLE public.card_transfers TO service_role;

-- ── 2. סוג ההתראה ─────────────────────────────────────────────────────
ALTER TABLE public.notifications
  DROP CONSTRAINT IF EXISTS notifications_type_check;
ALTER TABLE public.notifications
  ADD CONSTRAINT notifications_type_check CHECK (type = ANY (ARRAY[
    'shidduch_offer'::text, 'shidduch_response'::text, 'application_reviewed'::text,
    'application_submitted'::text, 'chat_message'::text, 'photo_request_submitted'::text,
    'photo_request_reviewed'::text, 'user_registered'::text, 'shidduch_closed_notice'::text,
    'third_party_card_created'::text, 'third_party_card_approved'::text,
    'application_message'::text, 'card_report'::text,
    'card_pending_approval'::text, 'card_approved'::text, 'card_rejected'::text,
    'proposal_disclosure_opened'::text,
    'card_updated'::text, 'card_photos_changed'::text,
    'admin_announcement'::text,
    'engagement_pending'::text,
    -- חדש
    'card_transfer'::text
  ]));

-- ── 3. התראות ─────────────────────────────────────────────────────────
-- נקרא מנתיבי השרת אחרי כל שינוי סטטוס. p_event הוא הסטטוס החדש.
CREATE OR REPLACE FUNCTION public.notify_card_transfer(p_transfer_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'auth'
AS $function$
DECLARE
  t      public.card_transfers%ROWTYPE;
  v_name text;
  v_card_link text;
BEGIN
  SELECT * INTO t FROM public.card_transfers WHERE id = p_transfer_id;
  IF NOT FOUND THEN
    RETURN;
  END IF;

  IF t.student_id IS NOT NULL THEN
    SELECT btrim(COALESCE(s.first_name, '') || ' ' || COALESCE(s.last_name, ''))
      INTO v_name
      FROM public.students s WHERE s.id = t.student_id;
    v_card_link := '/app/students/' || t.student_id;
  END IF;
  v_name := COALESCE(NULLIF(v_name, ''), 'כרטיס מיועד');

  IF t.status IN ('awaiting_admin', 'awaiting_admin_match') THEN
    INSERT INTO public.notifications (user_id, type, title, body, link, related_id)
    SELECT u.id, 'card_transfer',
           'בקשה להעברת ניהול כרטיס',
           CASE t.status
             WHEN 'awaiting_admin_match'
               THEN 'משתמש ביקש לקבל ניהול של כרטיס קיים. יש לאתר את הכרטיס.'
             ELSE 'העברת הניהול של ' || v_name || ' ממתינה לאישור ההנהלה.'
           END,
           '/app/admin/card-transfers',
           t.id
      FROM auth.users u
     WHERE public.has_role(u.id, 'admin');

  ELSIF t.status = 'awaiting_owner' AND t.from_user_id IS NOT NULL THEN
    INSERT INTO public.notifications (user_id, type, title, body, link, related_id)
    VALUES (t.from_user_id, 'card_transfer',
            'בקשה לקבלת ניהול הכרטיס',
            'התקבלה בקשה לקבל את ניהול הכרטיס של ' || v_name || '. ההעברה תתבצע רק באישורך.',
            v_card_link, t.id);

  ELSIF t.status = 'completed' THEN
    IF t.to_user_id IS NOT NULL THEN
      INSERT INTO public.notifications (user_id, type, title, body, link, related_id)
      VALUES (t.to_user_id, 'card_transfer',
              'ניהול הכרטיס הועבר אליך',
              'מעכשיו הכרטיס של ' || v_name || ' מנוהל בחשבון שלך.',
              v_card_link, t.id);
    END IF;
    IF t.from_user_id IS NOT NULL AND t.from_user_id IS DISTINCT FROM t.to_user_id THEN
      INSERT INTO public.notifications (user_id, type, title, body, link, related_id)
      VALUES (t.from_user_id, 'card_transfer',
              'ניהול הכרטיס הועבר',
              'ניהול הכרטיס של ' || v_name || ' הועבר לחשבון אחר, והוא כבר לא מופיע אצלך.',
              '/app', t.id);
    END IF;

  ELSIF t.status = 'rejected' THEN
    -- מי שיזם, והמקבל אם הוא מישהו אחר
    INSERT INTO public.notifications (user_id, type, title, body, link, related_id)
    SELECT DISTINCT r.uid, 'card_transfer',
           'בקשת העברת הניהול לא אושרה',
           'העברת הניהול של ' || v_name || ' לא אושרה'
             || COALESCE(': ' || NULLIF(btrim(t.rejection_reason), ''), '.'),
           '/app', t.id
      FROM (VALUES (t.created_by), (t.to_user_id)) AS r(uid)
     WHERE r.uid IS NOT NULL
       AND NOT public.has_role(r.uid, 'admin');
  END IF;
END;
$function$;

ALTER FUNCTION public.notify_card_transfer(uuid) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.notify_card_transfer(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.notify_card_transfer(uuid) TO service_role;

-- ── 4. ביצוע ההעברה ──────────────────────────────────────────────────
-- אטומי: נועל את ההעברה ואת הכרטיס, מוודא שהמנהל לא התחלף בינתיים, מחליף את
-- user_id, מעדכן את card_for ואת author_info לפי הקשר שהמקבל הצהיר, מבטל
-- העברות פתוחות אחרות של אותו כרטיס ושולח התראות.
--
-- p_author_info נבנה בשרת (שמות התוויות של הקשר חיים בקוד). fillReason שבו
-- עובר ל-student_private דרך trigger_stash_student_private_fields.
-- p_from_user_id: NULL במסלול admin, שבו מעבירים מהמנהל הנוכחי, יהיה מי שיהיה.
CREATE OR REPLACE FUNCTION public.execute_card_transfer(
  p_transfer_id uuid,
  p_author_info jsonb,
  p_admin_id    uuid
)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  t         public.card_transfers%ROWTYPE;
  v_owner   uuid;
  v_deleted timestamptz;
  v_card_for text;
BEGIN
  SELECT * INTO t FROM public.card_transfers WHERE id = p_transfer_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'transfer_not_found' USING ERRCODE = 'P0002';
  END IF;
  IF t.status NOT IN ('awaiting_admin', 'awaiting_owner') THEN
    RAISE EXCEPTION 'transfer_not_open' USING ERRCODE = '55000';
  END IF;
  IF t.student_id IS NULL OR t.to_user_id IS NULL THEN
    RAISE EXCEPTION 'transfer_incomplete' USING ERRCODE = '55000';
  END IF;

  SELECT s.user_id, s.deleted_at INTO v_owner, v_deleted
    FROM public.students s WHERE s.id = t.student_id FOR UPDATE;
  IF NOT FOUND OR v_deleted IS NOT NULL THEN
    RAISE EXCEPTION 'student_not_found' USING ERRCODE = 'P0002';
  END IF;
  IF t.kind <> 'admin' AND v_owner IS DISTINCT FROM t.from_user_id THEN
    RAISE EXCEPTION 'owner_changed' USING ERRCODE = '55000';
  END IF;
  IF v_owner = t.to_user_id THEN
    RAISE EXCEPTION 'already_owner' USING ERRCODE = '55000';
  END IF;

  v_card_for := CASE
    WHEN t.relation_type = 'self' THEN 'self'
    WHEN t.relation_type IN ('father', 'mother') THEN 'child'
    ELSE 'other'
  END;

  -- service role: הטריגרים של הכרטיס מתייחסים לכתיבה כאמינה. מעבר אל 'other'
  -- מאפס את אישורי הצד השלישי (enforce_third_party_approval_lock), ומנהל
  -- המערכת מאשר אותם מחדש מהכרטיס.
  UPDATE public.students
     SET user_id     = t.to_user_id,
         card_for    = v_card_for,
         author_info = COALESCE(p_author_info, author_info)
   WHERE id = t.student_id;

  UPDATE public.card_transfers
     SET status           = 'completed',
         from_user_id     = v_owner,
         completed_at     = now(),
         admin_decided_at = COALESCE(admin_decided_at, CASE WHEN p_admin_id IS NOT NULL THEN now() END),
         admin_decided_by = COALESCE(admin_decided_by, p_admin_id),
         owner_approved_at = CASE WHEN status = 'awaiting_owner' THEN now() ELSE owner_approved_at END,
         updated_at       = now()
   WHERE id = t.id;

  -- העברות פתוחות אחרות של אותו כרטיס כבר לא רלוונטיות
  UPDATE public.card_transfers
     SET status = 'cancelled', updated_at = now()
   WHERE student_id = t.student_id
     AND id <> t.id
     AND status IN ('awaiting_recipient', 'awaiting_owner', 'awaiting_admin');

  PERFORM public.notify_card_transfer(t.id);
END;
$function$;

ALTER FUNCTION public.execute_card_transfer(uuid, jsonb, uuid) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.execute_card_transfer(uuid, jsonb, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.execute_card_transfer(uuid, jsonb, uuid) TO service_role;

NOTIFY pgrst, 'reload schema';
