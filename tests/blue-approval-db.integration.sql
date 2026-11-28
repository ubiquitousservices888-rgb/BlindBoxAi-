\set ON_ERROR_STOP on
-- Never target a live or shared database. The runner creates this disposable DB.
DO $$ BEGIN
  IF current_database() <> 'blindboxai_blue_disposable' THEN
    RAISE EXCEPTION 'wrong database for test';
  END IF;
END $$;
BEGIN;
CREATE TABLE public.review_video_queue (
  research_run_id text PRIMARY KEY, video_url text NOT NULL, title text NOT NULL,
  vertical text NOT NULL, status text NOT NULL, approved_at timestamptz
);
INSERT INTO public.review_video_queue VALUES
 ('rv-1111111111111111','https://example.invalid/old.mp4','Legacy','other_collectible','published',now()),
 ('rv-2222222222222222','https://example.invalid/legacy.mp4','Legacy ready','other_collectible','ready_for_review',NULL);
\ir blue-approval-schema-candidate.sql
INSERT INTO public.review_video_queue (research_run_id,video_url,title,vertical,status,media_sha256)
VALUES ('rv-3333333333333333','https://example.invalid/new.mp4','Reviewed title','other_collectible','ready_for_review',repeat('a',64));
DO $test$
DECLARE s jsonb; n integer;
BEGIN
  s := jsonb_build_object('schema_version',1,'research_run_id','rv-3333333333333333',
    'video_url','https://example.invalid/new.mp4','reviewed_title','Reviewed title',
    'vertical','other_collectible','media_sha256',repeat('a',64),
    'youtube_audience','not_made_for_kids','channels',jsonb_build_object(
      'youtube',jsonb_build_object('title','Reviewed title','link','https://example.invalid/yt','caption','See https://example.invalid/yt','landing','Guide','promotion_mode','affiliate'),
      'tiktok',jsonb_build_object('title','Reviewed title','link','https://example.invalid/tt','caption','See https://example.invalid/tt','landing','Guide','promotion_mode','affiliate')));
  BEGIN
    UPDATE public.review_video_queue SET status='approved',approved_at=now() WHERE research_run_id='rv-3333333333333333';
    RAISE EXCEPTION 'FAIL URL-only approval';
  EXCEPTION WHEN check_violation THEN RAISE NOTICE 'PASS URL-only approval refused'; END;
  BEGIN
    UPDATE public.review_video_queue SET status='approved',approved_at=now(),approval_snapshot=s-'youtube_audience' WHERE research_run_id='rv-3333333333333333';
    RAISE EXCEPTION 'FAIL missing audience';
  EXCEPTION WHEN check_violation THEN RAISE NOTICE 'PASS missing audience refused'; END;
  BEGIN
    UPDATE public.review_video_queue SET status='approved',approved_at=now(),approval_snapshot=jsonb_set(s,'{reviewed_title}','"Changed"') WHERE research_run_id='rv-3333333333333333';
    RAISE EXCEPTION 'FAIL stale title';
  EXCEPTION WHEN check_violation THEN RAISE NOTICE 'PASS stale title refused'; END;
  BEGIN
    UPDATE public.review_video_queue SET status='approved',approved_at=now(),title='Changed',approval_snapshot=jsonb_set(s,'{reviewed_title}','"Changed"') WHERE research_run_id='rv-3333333333333333';
    RAISE EXCEPTION 'FAIL title changed within approval';
  EXCEPTION WHEN check_violation THEN RAISE NOTICE 'PASS title change within approval refused'; END;
  BEGIN
    UPDATE public.review_video_queue SET status='approved',approved_at=now(),approval_snapshot=s#-'{channels,tiktok}' WHERE research_run_id='rv-3333333333333333';
    RAISE EXCEPTION 'FAIL missing channel';
  EXCEPTION WHEN check_violation THEN RAISE NOTICE 'PASS missing channel refused'; END;
  BEGIN
    INSERT INTO public.review_video_queue (research_run_id,video_url,title,vertical,status,media_sha256)
    VALUES ('rv-4444444444444444','https://example.invalid/alias.mp4','Duplicate','other_collectible','ready_for_review',repeat('a',64));
    RAISE EXCEPTION 'FAIL cross-URL duplicate';
  EXCEPTION WHEN unique_violation THEN RAISE NOTICE 'PASS cross-URL duplicate refused'; END;
  BEGIN
    UPDATE public.review_video_queue SET media_sha256=repeat('b',64) WHERE research_run_id='rv-3333333333333333';
    RAISE EXCEPTION 'FAIL changed verified media hash';
  EXCEPTION WHEN check_violation THEN RAISE NOTICE 'PASS changed verified media hash refused'; END;
  BEGIN
    UPDATE public.review_video_queue SET media_sha256=NULL WHERE research_run_id='rv-3333333333333333';
    RAISE EXCEPTION 'FAIL cleared verified media hash';
  EXCEPTION WHEN check_violation THEN RAISE NOTICE 'PASS cleared verified media hash refused'; END;
  BEGIN
    UPDATE public.review_video_queue SET status='approved',approved_at=now(),video_url='https://example.invalid/changed.mp4',approval_snapshot=jsonb_set(s,'{video_url}','"https://example.invalid/changed.mp4"') WHERE research_run_id='rv-3333333333333333';
    RAISE EXCEPTION 'FAIL URL changed within approval';
  EXCEPTION WHEN check_violation THEN RAISE NOTICE 'PASS URL change within approval refused'; END;
  BEGIN
    UPDATE public.review_video_queue SET status='approved',approved_at=now(),research_run_id='rv-5555555555555555',approval_snapshot=jsonb_set(s,'{research_run_id}','"rv-5555555555555555"') WHERE research_run_id='rv-3333333333333333';
    RAISE EXCEPTION 'FAIL run changed within approval';
  EXCEPTION WHEN check_violation THEN RAISE NOTICE 'PASS run change within approval refused'; END;
  BEGIN
    UPDATE public.review_video_queue SET status='approved',approved_at=now(),vertical='sports_cards',approval_snapshot=jsonb_set(s,'{vertical}','"sports_cards"') WHERE research_run_id='rv-3333333333333333';
    RAISE EXCEPTION 'FAIL vertical changed within approval';
  EXCEPTION WHEN check_violation THEN RAISE NOTICE 'PASS vertical change within approval refused'; END;
  BEGIN
    UPDATE public.review_video_queue SET status='approved',approved_at=now(),approval_snapshot=jsonb_set(s,'{channels,youtube,promotion_mode}','"none"') WHERE research_run_id='rv-3333333333333333';
    RAISE EXCEPTION 'FAIL noncommercial mode with CTA';
  EXCEPTION WHEN check_violation THEN RAISE NOTICE 'PASS noncommercial mode with CTA refused'; END;
  BEGIN
    UPDATE public.review_video_queue SET status='approved',approved_at=now(),approval_snapshot=jsonb_set(s,'{channels,youtube,link}','null') WHERE research_run_id='rv-3333333333333333';
    RAISE EXCEPTION 'FAIL affiliate mode without CTA';
  EXCEPTION WHEN check_violation THEN RAISE NOTICE 'PASS affiliate mode without CTA refused'; END;
  -- Positive control inside a rollback-only subtransaction: do not consume the approval.
  BEGIN
    UPDATE public.review_video_queue SET status='approved',approved_at=now(),approval_snapshot=jsonb_set(jsonb_set(jsonb_set(s,'{channels,youtube,promotion_mode}','"none"'),'{channels,youtube,link}','null'),'{channels,youtube,caption}','"Educational research"') WHERE research_run_id='rv-3333333333333333';
    GET DIAGNOSTICS n=ROW_COUNT;
    IF n<>1 THEN RAISE EXCEPTION 'FAIL noncommercial approval'; END IF;
    RAISE EXCEPTION USING ERRCODE='P0002', MESSAGE='rollback positive control';
  EXCEPTION WHEN no_data_found THEN RAISE NOTICE 'PASS noncommercial mode with null link accepted'; END;
  UPDATE public.review_video_queue SET status='approved',approved_at=now(),approval_snapshot=s
  WHERE research_run_id='rv-3333333333333333' AND status='ready_for_review' AND title='Reviewed title' AND media_sha256=repeat('a',64);
  GET DIAGNOSTICS n=ROW_COUNT;
  IF n<>1 THEN RAISE EXCEPTION 'FAIL exact approval'; END IF;
  RAISE NOTICE 'PASS exact conditional approval';
  UPDATE public.review_video_queue SET status='approved',approved_at=now(),approval_snapshot=s
  WHERE research_run_id='rv-3333333333333333' AND status='ready_for_review';
  GET DIAGNOSTICS n=ROW_COUNT;
  IF n<>0 THEN RAISE EXCEPTION 'FAIL repeated approval'; END IF;
  RAISE NOTICE 'PASS repeated conditional approval changed zero rows';
  BEGIN
    UPDATE public.review_video_queue SET approval_snapshot=jsonb_set(s,'{youtube_audience}','"made_for_kids"') WHERE research_run_id='rv-3333333333333333';
    RAISE EXCEPTION 'FAIL changed audience';
  EXCEPTION WHEN check_violation THEN RAISE NOTICE 'PASS changed audience refused'; END;
  BEGIN
    UPDATE public.review_video_queue SET title='Changed after approval' WHERE research_run_id='rv-3333333333333333';
    RAISE EXCEPTION 'FAIL mutable reviewed title';
  EXCEPTION WHEN check_violation THEN RAISE NOTICE 'PASS mutable reviewed title refused'; END;
  BEGIN
    UPDATE public.review_video_queue SET status='publishing' WHERE research_run_id='rv-1111111111111111';
    RAISE EXCEPTION 'FAIL legacy publishing';
  EXCEPTION WHEN check_violation THEN RAISE NOTICE 'PASS legacy republishing refused'; END;
  UPDATE public.review_video_queue SET status='publishing' WHERE research_run_id='rv-3333333333333333';
  UPDATE public.review_video_queue SET status='published' WHERE research_run_id='rv-3333333333333333';
  IF (SELECT count(*) FROM public.review_video_queue WHERE status='published')<>2 THEN RAISE EXCEPTION 'FAIL publish or history'; END IF;
  RAISE NOTICE 'PASS approved publishing and historical row preserved';
END;
$test$;
ROLLBACK;
