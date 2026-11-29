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
DECLARE s jsonb; n integer; msg text; constraint_id text; denied_role text;
  direct_snapshot jsonb; invalid_snapshot jsonb; tracked_link text; channel text;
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
  EXCEPTION WHEN check_violation THEN
    GET STACKED DIAGNOSTICS msg = MESSAGE_TEXT;
    IF msg IS DISTINCT FROM 'approval timestamp requires snapshot' THEN RAISE EXCEPTION 'FAIL URL-only approval refused: unexpected guard %', msg; END IF;
    RAISE NOTICE 'PASS URL-only approval refused';
  END;
  BEGIN
    UPDATE public.review_video_queue SET status='approved',approved_at=now(),approval_snapshot=s-'youtube_audience' WHERE research_run_id='rv-3333333333333333';
    RAISE EXCEPTION 'FAIL missing audience';
  EXCEPTION WHEN check_violation THEN
    GET STACKED DIAGNOSTICS msg = MESSAGE_TEXT;
    IF msg IS DISTINCT FROM 'approval requires explicit YouTube audience' THEN RAISE EXCEPTION 'FAIL missing audience refused: unexpected guard %', msg; END IF;
    RAISE NOTICE 'PASS missing audience refused';
  END;
  BEGIN
    UPDATE public.review_video_queue SET status='approved',approved_at=now(),approval_snapshot=jsonb_set(s,'{reviewed_title}','"Changed"') WHERE research_run_id='rv-3333333333333333';
    RAISE EXCEPTION 'FAIL stale title';
  EXCEPTION WHEN check_violation THEN
    GET STACKED DIAGNOSTICS msg = MESSAGE_TEXT;
    IF msg IS DISTINCT FROM 'approval snapshot does not match queue identity' THEN RAISE EXCEPTION 'FAIL stale title refused: unexpected guard %', msg; END IF;
    RAISE NOTICE 'PASS stale title refused';
  END;
  BEGIN
    UPDATE public.review_video_queue SET status='approved',approved_at=now(),title='Changed',approval_snapshot=jsonb_set(s,'{reviewed_title}','"Changed"') WHERE research_run_id='rv-3333333333333333';
    RAISE EXCEPTION 'FAIL title changed within approval';
  EXCEPTION WHEN check_violation THEN
    GET STACKED DIAGNOSTICS msg = MESSAGE_TEXT;
    IF msg IS DISTINCT FROM 'reviewed title cannot change during approval' THEN RAISE EXCEPTION 'FAIL title change within approval refused: unexpected guard %', msg; END IF;
    RAISE NOTICE 'PASS title change within approval refused';
  END;
  BEGIN
    UPDATE public.review_video_queue SET status='approved',approved_at=now(),approval_snapshot=s#-'{channels,tiktok}' WHERE research_run_id='rv-3333333333333333';
    RAISE EXCEPTION 'FAIL missing channel';
  EXCEPTION WHEN check_violation THEN
    GET STACKED DIAGNOSTICS msg = MESSAGE_TEXT;
    IF msg IS DISTINCT FROM 'approval requires complete channel snapshots' THEN RAISE EXCEPTION 'FAIL missing channel refused: unexpected guard %', msg; END IF;
    RAISE NOTICE 'PASS missing channel refused';
  END;
  BEGIN
    INSERT INTO public.review_video_queue (research_run_id,video_url,title,vertical,status,media_sha256)
    VALUES ('rv-4444444444444444','https://example.invalid/alias.mp4','Duplicate','other_collectible','ready_for_review',repeat('a',64));
    RAISE EXCEPTION 'FAIL cross-URL duplicate';
  EXCEPTION WHEN unique_violation THEN
    GET STACKED DIAGNOSTICS constraint_id = CONSTRAINT_NAME;
    IF constraint_id IS DISTINCT FROM 'review_video_verified_media_unique' THEN RAISE EXCEPTION 'FAIL duplicate: unexpected constraint %', constraint_id; END IF;
    RAISE NOTICE 'PASS cross-URL duplicate refused';
  END;
  BEGIN
    UPDATE public.review_video_queue SET media_sha256=repeat('b',64) WHERE research_run_id='rv-3333333333333333';
    RAISE EXCEPTION 'FAIL changed verified media hash';
  EXCEPTION WHEN check_violation THEN
    GET STACKED DIAGNOSTICS msg = MESSAGE_TEXT;
    IF msg IS DISTINCT FROM 'verified media identity is immutable' THEN RAISE EXCEPTION 'FAIL changed verified media hash refused: unexpected guard %', msg; END IF;
    RAISE NOTICE 'PASS changed verified media hash refused';
  END;
  BEGIN
    UPDATE public.review_video_queue SET media_sha256=NULL WHERE research_run_id='rv-3333333333333333';
    RAISE EXCEPTION 'FAIL cleared verified media hash';
  EXCEPTION WHEN check_violation THEN
    GET STACKED DIAGNOSTICS msg = MESSAGE_TEXT;
    IF msg IS DISTINCT FROM 'verified media identity is immutable' THEN RAISE EXCEPTION 'FAIL cleared verified media hash refused: unexpected guard %', msg; END IF;
    RAISE NOTICE 'PASS cleared verified media hash refused';
  END;
  BEGIN
    UPDATE public.review_video_queue SET status='approved',approved_at=now(),video_url='https://example.invalid/changed.mp4',approval_snapshot=jsonb_set(s,'{video_url}','"https://example.invalid/changed.mp4"') WHERE research_run_id='rv-3333333333333333';
    RAISE EXCEPTION 'FAIL URL changed within approval';
  EXCEPTION WHEN check_violation THEN
    GET STACKED DIAGNOSTICS msg = MESSAGE_TEXT;
    IF msg IS DISTINCT FROM 'verified media URL is immutable' THEN RAISE EXCEPTION 'FAIL URL change within approval refused: unexpected guard %', msg; END IF;
    RAISE NOTICE 'PASS URL change within approval refused';
  END;
  BEGIN
    UPDATE public.review_video_queue SET status='approved',approved_at=now(),research_run_id='rv-5555555555555555',approval_snapshot=jsonb_set(s,'{research_run_id}','"rv-5555555555555555"') WHERE research_run_id='rv-3333333333333333';
    RAISE EXCEPTION 'FAIL run changed within approval';
  EXCEPTION WHEN check_violation THEN
    GET STACKED DIAGNOSTICS msg = MESSAGE_TEXT;
    IF msg IS DISTINCT FROM 'verified media run is immutable' THEN RAISE EXCEPTION 'FAIL run change within approval refused: unexpected guard %', msg; END IF;
    RAISE NOTICE 'PASS run change within approval refused';
  END;
  BEGIN
    UPDATE public.review_video_queue SET status='approved',approved_at=now(),vertical='sports_cards',approval_snapshot=jsonb_set(s,'{vertical}','"sports_cards"') WHERE research_run_id='rv-3333333333333333';
    RAISE EXCEPTION 'FAIL vertical changed within approval';
  EXCEPTION WHEN check_violation THEN
    GET STACKED DIAGNOSTICS msg = MESSAGE_TEXT;
    IF msg IS DISTINCT FROM 'verified media vertical is immutable' THEN RAISE EXCEPTION 'FAIL vertical change within approval refused: unexpected guard %', msg; END IF;
    RAISE NOTICE 'PASS vertical change within approval refused';
  END;
  BEGIN
    UPDATE public.review_video_queue SET status='approved',approved_at=now(),approval_snapshot=jsonb_set(s,'{channels,youtube,promotion_mode}','"none"') WHERE research_run_id='rv-3333333333333333';
    RAISE EXCEPTION 'FAIL noncommercial mode with CTA';
  EXCEPTION WHEN check_violation THEN
    GET STACKED DIAGNOSTICS msg = MESSAGE_TEXT;
    IF msg IS DISTINCT FROM 'noncommercial approval requires null CTA' THEN RAISE EXCEPTION 'FAIL noncommercial mode with CTA refused: unexpected guard %', msg; END IF;
    RAISE NOTICE 'PASS noncommercial mode with CTA refused';
  END;
  BEGIN
    UPDATE public.review_video_queue SET status='approved',approved_at=now(),approval_snapshot=jsonb_set(s,'{channels,youtube,link}','null') WHERE research_run_id='rv-3333333333333333';
    RAISE EXCEPTION 'FAIL affiliate mode without CTA';
  EXCEPTION WHEN check_violation THEN
    GET STACKED DIAGNOSTICS msg = MESSAGE_TEXT;
    IF msg IS DISTINCT FROM 'commercial approval requires matching HTTPS CTA' THEN RAISE EXCEPTION 'FAIL affiliate mode without CTA refused: unexpected guard %', msg; END IF;
    RAISE NOTICE 'PASS affiliate mode without CTA refused';
  END;
  BEGIN
    UPDATE public.review_video_queue SET video_url='https://example.invalid/changed.mp4' WHERE research_run_id='rv-3333333333333333';
    RAISE EXCEPTION 'FAIL verified URL change before approval refused';
  EXCEPTION WHEN check_violation THEN
    GET STACKED DIAGNOSTICS msg = MESSAGE_TEXT;
    IF msg IS DISTINCT FROM 'verified media URL is immutable' THEN RAISE EXCEPTION 'FAIL verified URL change before approval refused: unexpected guard %', msg; END IF;
    RAISE NOTICE 'PASS verified URL change before approval refused';
  END;
  BEGIN
    UPDATE public.review_video_queue SET research_run_id='rv-5555555555555555' WHERE research_run_id='rv-3333333333333333';
    RAISE EXCEPTION 'FAIL verified run change before approval refused';
  EXCEPTION WHEN check_violation THEN
    GET STACKED DIAGNOSTICS msg = MESSAGE_TEXT;
    IF msg IS DISTINCT FROM 'verified media run is immutable' THEN RAISE EXCEPTION 'FAIL verified run change before approval refused: unexpected guard %', msg; END IF;
    RAISE NOTICE 'PASS verified run change before approval refused';
  END;
  BEGIN
    UPDATE public.review_video_queue SET vertical='sports_cards' WHERE research_run_id='rv-3333333333333333';
    RAISE EXCEPTION 'FAIL verified vertical change before approval refused';
  EXCEPTION WHEN check_violation THEN
    GET STACKED DIAGNOSTICS msg = MESSAGE_TEXT;
    IF msg IS DISTINCT FROM 'verified media vertical is immutable' THEN RAISE EXCEPTION 'FAIL verified vertical change before approval refused: unexpected guard %', msg; END IF;
    RAISE NOTICE 'PASS verified vertical change before approval refused';
  END;
  direct_snapshot := s || '{"own_product_id":"sports_card_bundle"}';
  FOREACH channel IN ARRAY ARRAY['youtube','tiktok'] LOOP
    tracked_link := 'https://ubiquity6.gumroad.com/l/fxloos?utm_source=' || channel ||
      '&utm_campaign=bb-rv-3333333333333333';
    direct_snapshot := jsonb_set(direct_snapshot,ARRAY['channels',channel],
      jsonb_build_object('title','Reviewed title','link',tracked_link,
        'caption','See' || chr(10) || tracked_link,'landing','Guide','promotion_mode','own_product'));
  END LOOP;
  FOR invalid_snapshot IN SELECT snapshot FROM (VALUES
    (direct_snapshot-'own_product_id'),
    (direct_snapshot || '{"own_product_id":"unknown"}'),
    (direct_snapshot || '{"own_product_id":"fake_check"}'),
    (jsonb_set(jsonb_set(direct_snapshot,'{channels,youtube,link}','"https://example.invalid/other"'),
      '{channels,youtube,caption}','"https://example.invalid/other"')),
    (jsonb_set(direct_snapshot,'{channels,youtube,caption}',
      to_jsonb((direct_snapshot#>>'{channels,youtube,link}') || '&extra=wrong'))),
    (jsonb_set(direct_snapshot,'{channels,youtube,promotion_mode}','"affiliate"'))
  ) AS invalid(snapshot) LOOP
    BEGIN
      UPDATE public.review_video_queue SET status='approved',approved_at=now(),approval_snapshot=invalid_snapshot
      WHERE research_run_id='rv-3333333333333333';
      RAISE EXCEPTION 'FAIL invalid direct-product approval';
    EXCEPTION WHEN check_violation THEN
      GET STACKED DIAGNOSTICS msg = MESSAGE_TEXT;
      IF msg IS DISTINCT FROM 'direct-product approval requires matching catalog selection and CTA' THEN
        RAISE EXCEPTION 'FAIL direct-product approval: unexpected guard %', msg;
      END IF;
    END;
  END LOOP;
  RAISE NOTICE 'PASS missing, unknown, swapped and mismatched owner product selections refused';
  BEGIN
    UPDATE public.review_video_queue SET status='approved',approved_at=now(),approval_snapshot=direct_snapshot
    WHERE research_run_id='rv-3333333333333333';
    GET DIAGNOSTICS n=ROW_COUNT;
    IF n<>1 THEN RAISE EXCEPTION 'FAIL approved catalog product'; END IF;
    RAISE EXCEPTION USING ERRCODE='ZB001', MESSAGE='rollback product control';
  EXCEPTION WHEN SQLSTATE 'ZB001' THEN
    GET STACKED DIAGNOSTICS msg = MESSAGE_TEXT;
    IF msg IS DISTINCT FROM 'rollback product control' THEN RAISE EXCEPTION 'FAIL unexpected rollback reason %', msg; END IF;
    RAISE NOTICE 'PASS selected catalog product accepted with exact per-channel CTAs';
  END;
  -- Positive control inside a rollback-only subtransaction: do not consume the approval.
  BEGIN
    UPDATE public.review_video_queue SET status='approved',approved_at=now(),approval_snapshot=jsonb_set(jsonb_set(jsonb_set(s,'{channels,youtube,promotion_mode}','"none"'),'{channels,youtube,link}','null'),'{channels,youtube,caption}','"Educational research"') WHERE research_run_id='rv-3333333333333333';
    GET DIAGNOSTICS n=ROW_COUNT;
    IF n<>1 THEN RAISE EXCEPTION 'FAIL noncommercial approval'; END IF;
    RAISE EXCEPTION USING ERRCODE='ZB001', MESSAGE='rollback positive control';
  EXCEPTION WHEN SQLSTATE 'ZB001' THEN
    GET STACKED DIAGNOSTICS msg = MESSAGE_TEXT;
    IF msg IS DISTINCT FROM 'rollback positive control' THEN RAISE EXCEPTION 'FAIL unexpected rollback reason %', msg; END IF;
    RAISE NOTICE 'PASS noncommercial mode with null link accepted';
  END;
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
  EXCEPTION WHEN check_violation THEN
    GET STACKED DIAGNOSTICS msg = MESSAGE_TEXT;
    IF msg IS DISTINCT FROM 'approval snapshot is immutable' THEN RAISE EXCEPTION 'FAIL changed audience refused: unexpected guard %', msg; END IF;
    RAISE NOTICE 'PASS changed audience refused';
  END;
  BEGIN
    UPDATE public.review_video_queue SET title='Changed after approval' WHERE research_run_id='rv-3333333333333333';
    RAISE EXCEPTION 'FAIL mutable reviewed title';
  EXCEPTION WHEN check_violation THEN
    GET STACKED DIAGNOSTICS msg = MESSAGE_TEXT;
    IF msg IS DISTINCT FROM 'reviewed title is immutable after approval' THEN RAISE EXCEPTION 'FAIL mutable reviewed title refused: unexpected guard %', msg; END IF;
    RAISE NOTICE 'PASS mutable reviewed title refused';
  END;
  BEGIN
    UPDATE public.review_video_queue SET status='publishing' WHERE research_run_id='rv-1111111111111111';
    RAISE EXCEPTION 'FAIL legacy publishing';
  EXCEPTION WHEN check_violation THEN
    GET STACKED DIAGNOSTICS msg = MESSAGE_TEXT;
    IF msg IS DISTINCT FROM 'legacy or missing approval cannot publish' THEN RAISE EXCEPTION 'FAIL legacy republishing refused: unexpected guard %', msg; END IF;
    RAISE NOTICE 'PASS legacy republishing refused';
  END;
  BEGIN
    UPDATE public.review_video_queue SET status='published' WHERE research_run_id='rv-3333333333333333';
    RAISE EXCEPTION 'FAIL approved to published bypass';
  EXCEPTION WHEN check_violation THEN
    GET STACKED DIAGNOSTICS msg = MESSAGE_TEXT;
    IF msg IS DISTINCT FROM 'publishing transition required before published' THEN RAISE EXCEPTION 'FAIL wrong transition guard %', msg; END IF;
    RAISE NOTICE 'PASS approved to published bypass refused';
  END;
  UPDATE public.review_video_queue SET status='publishing' WHERE research_run_id='rv-3333333333333333';
  UPDATE public.review_video_queue SET status='approved' WHERE research_run_id='rv-3333333333333333';
  IF NOT EXISTS (SELECT 1 FROM public.review_video_queue WHERE research_run_id='rv-3333333333333333' AND status='approved' AND approval_snapshot=s) THEN RAISE EXCEPTION 'FAIL retry transition'; END IF;
  RAISE NOTICE 'PASS retry transition preserves snapshot';
  UPDATE public.review_video_queue SET status='publishing' WHERE research_run_id='rv-3333333333333333';
  BEGIN
    UPDATE public.review_video_queue SET status='published' WHERE research_run_id='rv-3333333333333333';
    RAISE EXCEPTION 'FAIL status-only publication';
  EXCEPTION WHEN check_violation THEN
    GET STACKED DIAGNOSTICS msg = MESSAGE_TEXT;
    IF msg IS DISTINCT FROM 'every approved channel needs a verified receipt before published' THEN RAISE EXCEPTION 'FAIL wrong receipt guard %', msg; END IF;
    RAISE NOTICE 'PASS status-only publication refused';
  END;
  UPDATE public.review_video_queue SET buffer_post_ids='{"youtube":"fixture-y","tiktok":"fixture-t"}' WHERE research_run_id='rv-3333333333333333';
  BEGIN
    INSERT INTO public.blue_publication_receipt VALUES ('rv-3333333333333333','youtube','fixture-y','https://www.youtube.com/shorts/fixtureY','public_player',now(),repeat('b',64),encode(sha256(convert_to(s->'channels'->'youtube'->>'caption','UTF8')),'hex'),repeat('a',64));
    RAISE EXCEPTION 'FAIL mismatched receipt snapshot';
  EXCEPTION WHEN check_violation THEN
    GET STACKED DIAGNOSTICS msg = MESSAGE_TEXT;
    IF msg IS DISTINCT FROM 'receipt snapshot digest mismatch' THEN RAISE EXCEPTION 'FAIL wrong receipt guard %', msg; END IF;
    RAISE NOTICE 'PASS mismatched receipt snapshot refused';
  END;
  BEGIN
    INSERT INTO public.blue_publication_receipt VALUES ('rv-3333333333333333','youtube','fixture-y','https://www.youtube.com/shorts/fixtureY','public_player',now(),encode(sha256(convert_to(s::text,'UTF8')),'hex'),repeat('b',64),repeat('a',64));
    RAISE EXCEPTION 'FAIL mismatched receipt caption';
  EXCEPTION WHEN check_violation THEN
    GET STACKED DIAGNOSTICS msg = MESSAGE_TEXT;
    IF msg IS DISTINCT FROM 'receipt caption digest mismatch' THEN RAISE EXCEPTION 'FAIL wrong receipt guard %', msg; END IF;
    RAISE NOTICE 'PASS mismatched receipt caption refused';
  END;
  BEGIN
    INSERT INTO public.blue_publication_receipt VALUES ('rv-3333333333333333','youtube','fixture-y','https://www.youtube.com/shorts/fixtureY','public_player',now(),encode(sha256(convert_to(s::text,'UTF8')),'hex'),encode(sha256(convert_to(s->'channels'->'youtube'->>'caption','UTF8')),'hex'),repeat('b',64));
    RAISE EXCEPTION 'FAIL mismatched receipt media';
  EXCEPTION WHEN check_violation THEN
    GET STACKED DIAGNOSTICS msg = MESSAGE_TEXT;
    IF msg IS DISTINCT FROM 'receipt media digest mismatch' THEN RAISE EXCEPTION 'FAIL wrong receipt guard %', msg; END IF;
    RAISE NOTICE 'PASS mismatched receipt media refused';
  END;
  BEGIN
    INSERT INTO public.blue_publication_receipt VALUES ('rv-3333333333333333','youtube','wrong-provider-id','https://www.youtube.com/shorts/fixtureY','public_player',now(),encode(sha256(convert_to(s::text,'UTF8')),'hex'),encode(sha256(convert_to(s->'channels'->'youtube'->>'caption','UTF8')),'hex'),repeat('a',64));
    RAISE EXCEPTION 'FAIL mismatched receipt provider id';
  EXCEPTION WHEN check_violation THEN
    GET STACKED DIAGNOSTICS msg = MESSAGE_TEXT;
    IF msg IS DISTINCT FROM 'receipt conflicts with accepted provider id' THEN RAISE EXCEPTION 'FAIL wrong receipt guard %', msg; END IF;
    RAISE NOTICE 'PASS mismatched receipt provider id refused';
  END;
  FOREACH denied_role IN ARRAY ARRAY['anon','authenticated','service_role'] LOOP
    BEGIN
      EXECUTE format('SET LOCAL ROLE %I', denied_role);
    INSERT INTO public.blue_publication_receipt VALUES ('rv-3333333333333333','youtube','fixture-y','https://www.youtube.com/shorts/fixtureY','public_player',now(),encode(sha256(convert_to(s::text,'UTF8')),'hex'),encode(sha256(convert_to(s->'channels'->'youtube'->>'caption','UTF8')),'hex'),repeat('a',64));
      RAISE EXCEPTION 'FAIL unauthorized receipt insert: %', denied_role;
    EXCEPTION WHEN insufficient_privilege THEN
      GET STACKED DIAGNOSTICS msg = MESSAGE_TEXT;
      IF msg IS DISTINCT FROM 'permission denied for table blue_publication_receipt' THEN RAISE EXCEPTION 'FAIL wrong permission denial %', msg; END IF;
      RAISE NOTICE 'PASS receipt insert refused for %', denied_role;
    END;
    RESET ROLE;
  END LOOP;
  SET LOCAL ROLE blue_receipt_verifier;
  INSERT INTO public.blue_publication_receipt VALUES ('rv-3333333333333333','youtube','fixture-y','https://www.youtube.com/shorts/fixtureY','public_player',now(),encode(sha256(convert_to(s::text,'UTF8')),'hex'),encode(sha256(convert_to(s->'channels'->'youtube'->>'caption','UTF8')),'hex'),repeat('a',64));
  RESET ROLE;
  RAISE NOTICE 'PASS restricted verifier inserted bound receipt';
  BEGIN
    UPDATE public.review_video_queue SET buffer_post_ids='{"youtube":"changed","tiktok":"fixture-t"}' WHERE research_run_id='rv-3333333333333333';
    RAISE EXCEPTION 'FAIL changed accepted post id';
  EXCEPTION WHEN check_violation THEN
    GET STACKED DIAGNOSTICS msg = MESSAGE_TEXT;
    IF msg IS DISTINCT FROM 'accepted receipt evidence is immutable' THEN RAISE EXCEPTION 'FAIL wrong accepted post guard %', msg; END IF;
    RAISE NOTICE 'PASS changed accepted post id refused after receipt';
  END;
  BEGIN
    UPDATE public.review_video_queue SET buffer_post_ids='{"youtube":null,"tiktok":"fixture-t"}' WHERE research_run_id='rv-3333333333333333';
    RAISE EXCEPTION 'FAIL cleared accepted post id';
  EXCEPTION WHEN check_violation THEN
    GET STACKED DIAGNOSTICS msg = MESSAGE_TEXT;
    IF msg IS DISTINCT FROM 'accepted receipt evidence is immutable' THEN RAISE EXCEPTION 'FAIL wrong accepted post guard %', msg; END IF;
    RAISE NOTICE 'PASS cleared accepted post id refused after receipt';
  END;
  BEGIN
    UPDATE public.review_video_queue SET buffer_post_ids='{"tiktok":"fixture-t"}' WHERE research_run_id='rv-3333333333333333';
    RAISE EXCEPTION 'FAIL removed accepted post id';
  EXCEPTION WHEN check_violation THEN
    GET STACKED DIAGNOSTICS msg = MESSAGE_TEXT;
    IF msg IS DISTINCT FROM 'accepted receipt evidence is immutable' THEN RAISE EXCEPTION 'FAIL wrong accepted post guard %', msg; END IF;
    RAISE NOTICE 'PASS removed accepted post id refused after receipt';
  END;
  BEGIN
    UPDATE public.review_video_queue SET status='published' WHERE research_run_id='rv-3333333333333333';
    RAISE EXCEPTION 'FAIL partial receipt publication';
  EXCEPTION WHEN check_violation THEN
    GET STACKED DIAGNOSTICS msg = MESSAGE_TEXT;
    IF msg IS DISTINCT FROM 'every approved channel needs a verified receipt before published' THEN RAISE EXCEPTION 'FAIL wrong partial receipt guard %', msg; END IF;
    RAISE NOTICE 'PASS partial receipt publication refused';
  END;
  INSERT INTO public.blue_publication_receipt VALUES ('rv-3333333333333333','tiktok','fixture-t','https://www.tiktok.com/@fixture/video/123456','public_player',now(),encode(sha256(convert_to(s::text,'UTF8')),'hex'),encode(sha256(convert_to(s->'channels'->'tiktok'->>'caption','UTF8')),'hex'),repeat('a',64));
  UPDATE public.review_video_queue SET status='published' WHERE research_run_id='rv-3333333333333333';
  IF (SELECT count(*) FROM public.review_video_queue WHERE status='published')<>2 THEN RAISE EXCEPTION 'FAIL publish or history'; END IF;
  RAISE NOTICE 'PASS both synthetic verified receipts required and historical row preserved';
END;
$test$;
\if :{?blue_race_setup}
-- Separate race run only: retain a synthetic ready row and expected snapshot.
INSERT INTO public.review_video_queue (research_run_id,video_url,title,vertical,status,media_sha256)
VALUES ('rv-6666666666666666','https://example.invalid/race.mp4','Reviewed title','other_collectible','ready_for_review',repeat('c',64));
CREATE TABLE public.blue_race_expected AS SELECT
  jsonb_set(jsonb_set(jsonb_set(approval_snapshot,'{research_run_id}','"rv-6666666666666666"'),'{video_url}','"https://example.invalid/race.mp4"'),'{media_sha256}',to_jsonb(repeat('c',64))) AS snapshot
FROM public.review_video_queue WHERE research_run_id='rv-3333333333333333';
COMMIT;
\else
ROLLBACK;
\endif
