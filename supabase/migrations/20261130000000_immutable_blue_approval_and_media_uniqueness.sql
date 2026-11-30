-- Additive migration: immutable Blue approval snapshot, canonical public title,
-- explicit owned-product selection, and atomic media SHA-256 uniqueness.

ALTER TABLE public.review_video_queue
  ADD COLUMN IF NOT EXISTS media_sha256 text,
  ADD COLUMN IF NOT EXISTS canonical_public_title text,
  ADD COLUMN IF NOT EXISTS selected_product text,
  ADD COLUMN IF NOT EXISTS youtube_audience text,
  ADD COLUMN IF NOT EXISTS approval_snapshot jsonb,
  ADD COLUMN IF NOT EXISTS approval_digest text,
  ADD COLUMN IF NOT EXISTS duplicate_review_status text NOT NULL DEFAULT 'clear',
  ADD COLUMN IF NOT EXISTS suspected_duplicate_of text;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'review_video_media_sha256_format'
      AND conrelid = 'public.review_video_queue'::regclass
  ) THEN
    ALTER TABLE public.review_video_queue
      ADD CONSTRAINT review_video_media_sha256_format
      CHECK (media_sha256 IS NULL OR media_sha256 ~ '^[a-f0-9]{64}$');
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'review_video_approval_digest_format'
      AND conrelid = 'public.review_video_queue'::regclass
  ) THEN
    ALTER TABLE public.review_video_queue
      ADD CONSTRAINT review_video_approval_digest_format
      CHECK (approval_digest IS NULL OR approval_digest ~ '^[a-f0-9]{64}$');
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'review_video_youtube_audience_check'
      AND conrelid = 'public.review_video_queue'::regclass
  ) THEN
    ALTER TABLE public.review_video_queue
      ADD CONSTRAINT review_video_youtube_audience_check
      CHECK (youtube_audience IS NULL OR youtube_audience IN ('made_for_kids', 'not_made_for_kids'));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'review_video_duplicate_review_status_check'
      AND conrelid = 'public.review_video_queue'::regclass
  ) THEN
    ALTER TABLE public.review_video_queue
      ADD CONSTRAINT review_video_duplicate_review_status_check
      CHECK (duplicate_review_status IN ('clear', 'suspected_reencode', 'confirmed_distinct'));
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS review_video_verified_media_unique
  ON public.review_video_queue (media_sha256)
  WHERE media_sha256 IS NOT NULL AND status <> 'rejected';

-- Fail closed on newly approved rows. Legacy rows are not retroactively changed.
CREATE OR REPLACE FUNCTION public.review_video_blue_approval_guard()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND OLD.approval_digest IS NOT NULL THEN
    IF NEW.approval_digest IS DISTINCT FROM OLD.approval_digest
      OR NEW.approval_snapshot IS DISTINCT FROM OLD.approval_snapshot
      OR NEW.media_sha256 IS DISTINCT FROM OLD.media_sha256
      OR NEW.canonical_public_title IS DISTINCT FROM OLD.canonical_public_title
      OR NEW.selected_product IS DISTINCT FROM OLD.selected_product
      OR NEW.youtube_audience IS DISTINCT FROM OLD.youtube_audience
      OR NEW.video_url IS DISTINCT FROM OLD.video_url
      OR NEW.title IS DISTINCT FROM OLD.title
      OR NEW.research_run_id IS DISTINCT FROM OLD.research_run_id THEN
      RAISE EXCEPTION 'Immutable Blue approval identity cannot be changed' USING ERRCODE = '23514';
    END IF;
  END IF;
  IF NEW.status = 'approved' AND (TG_OP = 'INSERT' OR OLD.status IS DISTINCT FROM 'approved') THEN
    IF NEW.approval_snapshot IS NULL OR NEW.approval_digest IS NULL
      OR NEW.media_sha256 IS NULL OR NEW.youtube_audience IS NULL
      OR NEW.canonical_public_title IS NULL THEN
      RAISE EXCEPTION 'Complete Blue approval identity required' USING ERRCODE = '23514';
    END IF;
    IF NEW.approval_snapshot->>'research_run_id' IS DISTINCT FROM NEW.research_run_id
      OR NEW.approval_snapshot->>'video_url' IS DISTINCT FROM NEW.video_url
      OR NEW.approval_snapshot->>'media_sha256' IS DISTINCT FROM NEW.media_sha256
      OR NEW.approval_snapshot->>'reviewed_title' IS DISTINCT FROM NEW.title
      OR NEW.approval_snapshot->>'canonical_public_title' IS DISTINCT FROM NEW.canonical_public_title
      OR NEW.approval_snapshot->>'youtube_audience' IS DISTINCT FROM NEW.youtube_audience THEN
      RAISE EXCEPTION 'Blue approval snapshot does not match row' USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS review_video_blue_approval_guard_trigger ON public.review_video_queue;
CREATE TRIGGER review_video_blue_approval_guard_trigger
BEFORE INSERT OR UPDATE ON public.review_video_queue
FOR EACH ROW EXECUTE FUNCTION public.review_video_blue_approval_guard();
