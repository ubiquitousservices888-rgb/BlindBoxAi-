-- DRAFT SQL: execute only against the disposable CI database until independently reviewed.
-- Hashes must be computed by trusted server code from actual stored bytes; this
-- database fence enforces uniqueness, not proof that the supplied hash is true.
DO $$ BEGIN
  IF current_database() <> 'blindboxai_blue_disposable' THEN
    RAISE EXCEPTION 'candidate is disposable-only';
  END IF;
END $$;
ALTER TABLE public.review_video_queue
  ADD COLUMN media_sha256 text,
  ADD COLUMN approval_snapshot jsonb,
  ADD CONSTRAINT review_video_media_sha256_format
    CHECK (media_sha256 IS NULL OR media_sha256 ~ '^[a-f0-9]{64}$');
CREATE UNIQUE INDEX review_video_verified_media_unique
  ON public.review_video_queue (media_sha256) WHERE media_sha256 IS NOT NULL;

-- Synthetic proof ledger: only a separately authorized verifier may insert.
CREATE TABLE public.blue_publication_receipt (
  research_run_id text NOT NULL REFERENCES public.review_video_queue(research_run_id),
  channel text NOT NULL CHECK (channel IN ('youtube','tiktok')),
  provider_post_id text NOT NULL CHECK (provider_post_id ~ '^[A-Za-z0-9_-]+$'),
  public_url text NOT NULL,
  proof_kind text NOT NULL CHECK (proof_kind='public_player'),
  verified_at timestamptz NOT NULL,
  PRIMARY KEY (research_run_id,channel),
  UNIQUE (channel,provider_post_id), UNIQUE (channel,public_url),
  CHECK ((channel='youtube' AND public_url ~ '^https://www[.]youtube[.]com/shorts/[A-Za-z0-9_-]+$') OR
         (channel='tiktok' AND public_url ~ '^https://www[.]tiktok[.]com/@[A-Za-z0-9_.-]+/video/[0-9]+$'))
);
CREATE FUNCTION public.blue_receipt_immutable() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
BEGIN RAISE EXCEPTION 'verified publication receipt is immutable' USING ERRCODE='23514'; END $$;
CREATE TRIGGER blue_receipt_immutable BEFORE UPDATE OR DELETE ON public.blue_publication_receipt
FOR EACH ROW EXECUTE FUNCTION public.blue_receipt_immutable();
CREATE FUNCTION public.review_video_blue_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $guard$
DECLARE
  channel text;
  entry jsonb;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.approval_snapshot IS NOT NULL OR NEW.approved_at IS NOT NULL OR
       NEW.status IN ('approved','publishing','published') THEN
      RAISE EXCEPTION 'approval requires ready-to-approved transition' USING ERRCODE = '23514';
    END IF;
  ELSE
    IF OLD.media_sha256 IS NOT NULL AND NEW.media_sha256 IS DISTINCT FROM OLD.media_sha256 THEN
      RAISE EXCEPTION 'verified media identity is immutable' USING ERRCODE = '23514';
    END IF;
    IF OLD.media_sha256 IS NOT NULL AND NEW.video_url IS DISTINCT FROM OLD.video_url THEN
      RAISE EXCEPTION 'verified media URL is immutable' USING ERRCODE = '23514';
    END IF;
    IF OLD.media_sha256 IS NOT NULL AND NEW.research_run_id IS DISTINCT FROM OLD.research_run_id THEN
      RAISE EXCEPTION 'verified media run is immutable' USING ERRCODE = '23514';
    END IF;
    IF OLD.media_sha256 IS NOT NULL AND NEW.vertical IS DISTINCT FROM OLD.vertical THEN
      RAISE EXCEPTION 'verified media vertical is immutable' USING ERRCODE = '23514';
    END IF;
    IF OLD.approval_snapshot IS NOT NULL THEN
      IF NEW.title IS DISTINCT FROM OLD.title THEN
        RAISE EXCEPTION 'reviewed title is immutable after approval' USING ERRCODE = '23514';
      END IF;
      IF NEW.approval_snapshot IS DISTINCT FROM OLD.approval_snapshot OR
         NEW.approved_at IS DISTINCT FROM OLD.approved_at THEN
        RAISE EXCEPTION 'approval snapshot is immutable' USING ERRCODE = '23514';
      END IF;
    ELSIF NEW.approval_snapshot IS NOT NULL THEN
      IF OLD.status IS DISTINCT FROM 'ready_for_review' OR NEW.status IS DISTINCT FROM 'approved' OR
         OLD.approved_at IS NOT NULL OR NEW.approved_at IS NULL OR OLD.media_sha256 IS NULL OR
         NEW.media_sha256 IS DISTINCT FROM OLD.media_sha256 OR
         NEW.research_run_id IS DISTINCT FROM OLD.research_run_id OR NEW.video_url IS DISTINCT FROM OLD.video_url OR
         NEW.vertical IS DISTINCT FROM OLD.vertical THEN
        RAISE EXCEPTION 'approval requires previously verified staged media' USING ERRCODE = '23514';
      END IF;
      IF NEW.title IS DISTINCT FROM OLD.title THEN
        RAISE EXCEPTION 'reviewed title cannot change during approval' USING ERRCODE = '23514';
      END IF;
    ELSIF NEW.approved_at IS DISTINCT FROM OLD.approved_at THEN
      RAISE EXCEPTION 'approval timestamp requires snapshot' USING ERRCODE = '23514';
    END IF;
    IF NEW.approval_snapshot IS NULL AND
       (NEW.status IN ('approved','publishing') OR
        (NEW.status = 'published' AND OLD.status IS DISTINCT FROM 'published')) THEN
      RAISE EXCEPTION 'legacy or missing approval cannot publish' USING ERRCODE = '23514';
    END IF;
    -- This draft tests the state boundary only. External receipt authenticity
    -- must still be enforced by the authorized publisher and receipt verifier.
    IF NEW.status = 'published' AND OLD.status NOT IN ('publishing','published') THEN
      RAISE EXCEPTION 'publishing transition required before published' USING ERRCODE = '23514';
    END IF;
    IF NEW.status='published' AND OLD.status IS DISTINCT FROM 'published' AND EXISTS (
      SELECT 1 FROM jsonb_object_keys(OLD.approval_snapshot->'channels') AS c(channel)
      WHERE NOT EXISTS (SELECT 1 FROM public.blue_publication_receipt r
        WHERE r.research_run_id=OLD.research_run_id AND r.channel=c.channel)
    ) THEN
      RAISE EXCEPTION 'every approved channel needs a verified receipt before published' USING ERRCODE='23514';
    END IF;
  END IF;

  IF NEW.approval_snapshot IS NOT NULL THEN
    IF (jsonb_typeof(NEW.approval_snapshot) = 'object' AND
        NEW.approval_snapshot->'schema_version' = '1'::jsonb AND
        NEW.approved_at IS NOT NULL AND NEW.media_sha256 IS NOT NULL AND
        NEW.approval_snapshot->>'research_run_id' = NEW.research_run_id AND
        NEW.approval_snapshot->>'video_url' = NEW.video_url AND
        NEW.approval_snapshot->>'reviewed_title' = NEW.title AND
        NEW.approval_snapshot->>'vertical' = NEW.vertical AND
        NEW.approval_snapshot->>'media_sha256' = NEW.media_sha256 AND
        jsonb_typeof(NEW.approval_snapshot->'channels') = 'object' AND
        ((NEW.approval_snapshot->'channels') - 'youtube'::text - 'tiktok'::text) = '{}'::jsonb) IS NOT TRUE THEN
      RAISE EXCEPTION 'approval snapshot does not match queue identity' USING ERRCODE = '23514';
    END IF;
    IF (NEW.approval_snapshot->>'youtube_audience' IN ('made_for_kids','not_made_for_kids')) IS NOT TRUE THEN
      RAISE EXCEPTION 'approval requires explicit YouTube audience' USING ERRCODE = '23514';
    END IF;
    FOREACH channel IN ARRAY ARRAY['youtube','tiktok'] LOOP
      entry := NEW.approval_snapshot->'channels'->channel;
      IF (jsonb_typeof(entry) = 'object' AND
          jsonb_typeof(entry->'title') = 'string' AND length(entry->>'title') > 0 AND
          jsonb_typeof(entry->'caption') = 'string' AND length(entry->>'caption') > 0 AND
          jsonb_typeof(entry->'landing') = 'string' AND length(entry->>'landing') > 0 AND
          entry->>'promotion_mode' IN ('affiliate','own_product','none')) IS NOT TRUE THEN
        RAISE EXCEPTION 'approval requires complete channel snapshots' USING ERRCODE = '23514';
      END IF;
      IF entry->>'promotion_mode' = 'none' THEN
        IF (entry->'link' = 'null'::jsonb) IS NOT TRUE THEN
          RAISE EXCEPTION 'noncommercial approval requires null CTA' USING ERRCODE = '23514';
        END IF;
      ELSIF (jsonb_typeof(entry->'link') = 'string' AND entry->>'link' LIKE 'https://%' AND
             strpos(entry->>'caption',entry->>'link') > 0) IS NOT TRUE THEN
        RAISE EXCEPTION 'commercial approval requires matching HTTPS CTA' USING ERRCODE = '23514';
      END IF;
    END LOOP;
  END IF;
  RETURN NEW;
END;
$guard$;
REVOKE ALL ON FUNCTION public.review_video_blue_guard() FROM PUBLIC;
CREATE TRIGGER review_video_blue_guard BEFORE INSERT OR UPDATE ON public.review_video_queue
FOR EACH ROW EXECUTE FUNCTION public.review_video_blue_guard();
