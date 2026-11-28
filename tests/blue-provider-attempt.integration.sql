\set ON_ERROR_STOP on
-- Disposable experiment only: the queue and provider receipts are synthetic.
DO $$ BEGIN
  IF current_database() <> 'blindboxai_blue_disposable' THEN
    RAISE EXCEPTION 'wrong database for provider attempt test';
  END IF;
END $$;
ALTER TABLE public.review_video_queue
  ADD COLUMN publishing_at timestamptz,
  ADD COLUMN buffer_post_ids jsonb NOT NULL DEFAULT '{}';
CREATE TABLE public.blue_provider_attempt (
  research_run_id text NOT NULL REFERENCES public.review_video_queue(research_run_id),
  channel text NOT NULL CHECK (channel IN ('youtube','tiktok')),
  lease_token timestamptz NOT NULL,
  attempted_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (research_run_id, channel)
);
-- Return true exactly once per run/channel. Never grant create permission on a
-- retry, even when the first response was lost. No provider request is made here.
CREATE FUNCTION public.reserve_blue_provider_attempt(p_run text, p_channel text, p_lease timestamptz)
RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE n integer;
BEGIN
  PERFORM 1 FROM public.review_video_queue q
  WHERE q.research_run_id=p_run AND q.status='publishing' AND q.publishing_at=p_lease
    AND q.approval_snapshot IS NOT NULL AND p_channel IN ('youtube','tiktok')
    AND (q.approval_snapshot->'channels') ? p_channel
    AND NULLIF(btrim(q.buffer_post_ids->>p_channel),'') IS NULL
  FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  INSERT INTO public.blue_provider_attempt(research_run_id,channel,lease_token)
  VALUES (p_run,p_channel,p_lease) ON CONFLICT DO NOTHING;
  GET DIAGNOSTICS n=ROW_COUNT;
  RETURN n=1;
END $$;
-- Stand-ins for Supabase roles in this disposable cluster. Deliberately grant
-- defaults first, then remove them to exercise explicit privilege revocation.
CREATE ROLE anon NOLOGIN;
CREATE ROLE authenticated NOLOGIN;
CREATE ROLE service_role NOLOGIN;
CREATE ROLE blue_receipt_verifier NOLOGIN;
GRANT EXECUTE ON FUNCTION public.reserve_blue_provider_attempt(text,text,timestamptz) TO anon,authenticated;
GRANT ALL ON public.blue_provider_attempt,public.blue_publication_receipt TO anon,authenticated;
REVOKE ALL ON FUNCTION public.reserve_blue_provider_attempt(text,text,timestamptz) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON public.blue_provider_attempt,public.blue_publication_receipt FROM PUBLIC,anon,authenticated;
GRANT USAGE ON SCHEMA public TO anon,authenticated,service_role,blue_receipt_verifier;
GRANT EXECUTE ON FUNCTION public.reserve_blue_provider_attempt(text,text,timestamptz) TO service_role;
GRANT SELECT,UPDATE ON public.review_video_queue TO service_role;
GRANT SELECT,INSERT ON public.blue_provider_attempt TO service_role;
GRANT SELECT ON public.blue_publication_receipt TO service_role;
GRANT SELECT,INSERT ON public.blue_publication_receipt TO blue_receipt_verifier;
ALTER TABLE public.blue_provider_attempt ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.blue_publication_receipt ENABLE ROW LEVEL SECURITY;
CREATE POLICY blue_attempt_service ON public.blue_provider_attempt TO service_role USING (true) WITH CHECK (true);
CREATE POLICY blue_receipt_service_read ON public.blue_publication_receipt FOR SELECT TO service_role USING (true);
CREATE POLICY blue_receipt_verifier_read ON public.blue_publication_receipt FOR SELECT TO blue_receipt_verifier USING (true);
CREATE POLICY blue_receipt_verifier_insert ON public.blue_publication_receipt FOR INSERT TO blue_receipt_verifier WITH CHECK (true);
-- A reservation is evidence of an ambiguous attempt, not a verified receipt.
-- Never erase it, reclaim a held lease, or reopen a row with an unresolved attempt.
CREATE FUNCTION public.blue_provider_attempt_immutable() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
BEGIN
  RAISE EXCEPTION 'provider attempt evidence is immutable' USING ERRCODE='23514';
END $$;
CREATE TRIGGER blue_provider_attempt_immutable BEFORE UPDATE OR DELETE ON public.blue_provider_attempt
FOR EACH ROW EXECUTE FUNCTION public.blue_provider_attempt_immutable();
CREATE FUNCTION public.blue_provider_attempt_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
BEGIN
  IF OLD.status='needs_reconciliation' AND NEW.status IS DISTINCT FROM OLD.status THEN
    RAISE EXCEPTION 'reconciliation cannot reenter normal publishing' USING ERRCODE='23514';
  END IF;
  IF OLD.status='publishing' AND NEW.status='publishing' AND NEW.publishing_at IS DISTINCT FROM OLD.publishing_at THEN
    RAISE EXCEPTION 'publishing lease cannot be reclaimed' USING ERRCODE='23514';
  END IF;
  IF OLD.status='publishing' AND NEW.status NOT IN ('publishing','approved','published','needs_reconciliation') THEN
    RAISE EXCEPTION 'invalid publishing exit' USING ERRCODE='23514';
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_each_text(OLD.buffer_post_ids) AS prior(channel,id)
    WHERE NULLIF(btrim(prior.id),'') IS NOT NULL AND NEW.buffer_post_ids->>prior.channel IS DISTINCT FROM prior.id) THEN
    RAISE EXCEPTION 'accepted receipt evidence is immutable' USING ERRCODE='23514';
  END IF;
  IF OLD.status='publishing' AND NEW.status IN ('approved','published') AND EXISTS (
    SELECT 1 FROM public.blue_provider_attempt a WHERE a.research_run_id=OLD.research_run_id
    AND NULLIF(btrim(OLD.buffer_post_ids->>a.channel),'') IS NULL
  ) THEN
    RAISE EXCEPTION 'unresolved provider attempt requires reconciliation' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER blue_provider_attempt_guard BEFORE UPDATE ON public.review_video_queue
FOR EACH ROW EXECUTE FUNCTION public.blue_provider_attempt_guard();
-- This row was approved by the preceding two-session test.
UPDATE public.review_video_queue SET status='publishing',publishing_at=clock_timestamp(),buffer_post_ids='{"youtube":null}'
WHERE research_run_id='rv-6666666666666666' AND status='approved';
