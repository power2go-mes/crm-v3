BEGIN;

CREATE TABLE IF NOT EXISTS public.crm_calendar_feed_tokens (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  label TEXT NOT NULL DEFAULT 'Google Calendar feed',
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_used_at TIMESTAMPTZ
);

ALTER TABLE public.crm_calendar_feed_tokens ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "calendar_feed_tokens_owner_policy" ON public.crm_calendar_feed_tokens;
CREATE POLICY "calendar_feed_tokens_owner_policy" ON public.crm_calendar_feed_tokens
  FOR ALL TO authenticated USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());

GRANT SELECT, INSERT, UPDATE, DELETE ON public.crm_calendar_feed_tokens TO authenticated;

COMMIT;
