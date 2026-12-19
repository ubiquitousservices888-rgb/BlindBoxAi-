-- Disposable schema candidate, NOT an applied migration.
-- The primary key is the content-hash/destination claim; never expire or reuse it.
create role blindboxai_native_claim_writer nologin nosuperuser nocreatedb nocreaterole noinherit nobypassrls;
create table public.buffer_native_draft_claims (
  claim_key text primary key check (claim_key ~ '^[a-f0-9]{64}$'),
  identity text not null check (identity ~ '^[a-f0-9]{64}$'),
  capability_hash text not null unique check (capability_hash ~ '^[a-f0-9]{64}$'),
  observed_post_id text unique check (observed_post_id ~ '^[A-Za-z0-9_-]{1,200}$'),
  confirmed boolean not null default false,
  created_at timestamptz not null default now(),
  check (not confirmed or observed_post_id is not null)
);
alter table public.buffer_native_draft_claims enable row level security;
revoke all on public.buffer_native_draft_claims from public, anon, authenticated, service_role;
grant usage on schema public to blindboxai_native_claim_writer;
-- The reader can reconcile existing claims but cannot read the capability digest.
grant select (claim_key, identity, observed_post_id, confirmed, created_at) on public.buffer_native_draft_claims to service_role;
grant select (claim_key, identity, observed_post_id, confirmed),
  insert (claim_key, identity, capability_hash), update (observed_post_id, confirmed)
  on public.buffer_native_draft_claims to blindboxai_native_claim_writer;
-- A shared role alone is insufficient: each request must prove possession of the
-- unique random 256-bit capability of the row it acquired. The digest is never
-- selectable or mutable by the writer. PostgREST supplies request.headers.
create policy native_claim_writer_read on public.buffer_native_draft_claims for select to blindboxai_native_claim_writer using (capability_hash = encode(sha256(convert_to(nullif(current_setting('request.headers', true), '')::jsonb ->> 'x-blindbox-claim-capability', 'UTF8')), 'hex'));
create policy native_claim_writer_insert on public.buffer_native_draft_claims for insert to blindboxai_native_claim_writer with check (capability_hash = encode(sha256(convert_to(nullif(current_setting('request.headers', true), '')::jsonb ->> 'x-blindbox-claim-capability', 'UTF8')), 'hex') and (nullif(current_setting('request.headers', true), '')::jsonb ->> 'x-blindbox-claim-capability') ~ '^[a-f0-9]{64}$' and observed_post_id is null and confirmed = false);
create policy native_claim_writer_update on public.buffer_native_draft_claims for update to blindboxai_native_claim_writer using (capability_hash = encode(sha256(convert_to(nullif(current_setting('request.headers', true), '')::jsonb ->> 'x-blindbox-claim-capability', 'UTF8')), 'hex') and not confirmed) with check (capability_hash = encode(sha256(convert_to(nullif(current_setting('request.headers', true), '')::jsonb ->> 'x-blindbox-claim-capability', 'UTF8')), 'hex'));
-- The trigger and column grants constrain receipt state transitions. No DELETE
-- or identity mutation is granted. No role membership or credential is created.

-- Prevent receipt replacement or reopening a confirmed claim even if a caller
-- accidentally omits the expected-state filters. No client can change identity.
create function public.buffer_native_draft_immutable() returns trigger
language plpgsql security invoker set search_path = pg_catalog as $$
begin
  if new.claim_key is distinct from old.claim_key or new.identity is distinct from old.identity
     or new.capability_hash is distinct from old.capability_hash
     or new.created_at is distinct from old.created_at
     or (old.observed_post_id is not null and new.observed_post_id is distinct from old.observed_post_id)
     or (old.confirmed and not new.confirmed) then
    raise exception 'immutable_native_draft_claim';
  end if;
  if new.confirmed and not old.confirmed and old.observed_post_id is null then
    raise exception 'native_draft_receipt_checkpoint_required';
  end if;
  return new;
end $$;
revoke all on function public.buffer_native_draft_immutable() from public, anon, authenticated, service_role;
create trigger buffer_native_draft_immutable before update on public.buffer_native_draft_claims
  for each row execute function public.buffer_native_draft_immutable();

-- Disposable schema candidate only; not a deployed migration.
-- Separate database writers are NOLOGIN until a governed deployment assigns
-- dedicated credentials. The existing publisher service_role can only read.
create role blindboxai_native_review_writer nologin;
create role blindboxai_native_clearance_writer nologin;

create table public.buffer_native_review_decisions (
  run_id text not null check (run_id ~ '^rv-[a-f0-9]{16}$'),
  destination_id text not null check (destination_id ~ '^[a-f0-9]{24}$'),
  reviewer_id text not null check (reviewer_id ~ '^[A-Za-z0-9._:/-]{8,240}$'),
  payload text not null check (octet_length(payload) between 1 and 65536),
  signature text not null check (signature ~ '^[A-Za-z0-9_-]{86}$'),
  created_at timestamptz not null default now(),
  revoked_at timestamptz,
  primary key (run_id, destination_id),
  check (revoked_at is null or revoked_at >= created_at)
);
create table public.buffer_native_clearances (
  run_id text not null,
  destination_id text not null,
  payload text not null check (octet_length(payload) between 1 and 65536),
  signature text not null check (signature ~ '^[A-Za-z0-9_-]{86}$'),
  created_at timestamptz not null default now(),
  primary key (run_id, destination_id),
  foreign key (run_id, destination_id) references public.buffer_native_review_decisions (run_id, destination_id)
);
alter table public.buffer_native_review_decisions enable row level security;
alter table public.buffer_native_clearances enable row level security;
revoke all on public.buffer_native_review_decisions, public.buffer_native_clearances from public, anon, authenticated, service_role;
grant usage on schema public to blindboxai_native_review_writer, blindboxai_native_clearance_writer;
grant select on public.buffer_native_review_decisions, public.buffer_native_clearances to service_role;
grant select, insert (run_id,destination_id,reviewer_id,payload,signature), update (revoked_at) on public.buffer_native_review_decisions to blindboxai_native_review_writer;
grant select on public.buffer_native_review_decisions to blindboxai_native_clearance_writer;
grant select, insert (run_id,destination_id,payload,signature) on public.buffer_native_clearances to blindboxai_native_clearance_writer;
create policy native_review_writer_read on public.buffer_native_review_decisions for select to blindboxai_native_review_writer using (true);
create policy native_review_writer_insert on public.buffer_native_review_decisions for insert to blindboxai_native_review_writer with check (revoked_at is null);
create policy native_review_writer_revoke on public.buffer_native_review_decisions for update to blindboxai_native_review_writer using (revoked_at is null) with check (revoked_at is not null);
create policy native_issuer_read_decision on public.buffer_native_review_decisions for select to blindboxai_native_clearance_writer using (true);
create policy native_issuer_read_clearance on public.buffer_native_clearances for select to blindboxai_native_clearance_writer using (true);
create policy native_issuer_insert_clearance on public.buffer_native_clearances for insert to blindboxai_native_clearance_writer with check (
  exists (select 1 from public.buffer_native_review_decisions d where d.run_id = buffer_native_clearances.run_id and d.destination_id = buffer_native_clearances.destination_id and d.revoked_at is null)
);
-- Review decisions and issued envelopes are immutable. Revocation is monotonic;
-- a revoked run cannot be automatically reopened. The verifier still checks
-- live revocation immediately before every send, even if a clearance exists.
create function public.buffer_native_review_monotonic() returns trigger
language plpgsql security invoker set search_path = pg_catalog as $$
begin
  if new.run_id is distinct from old.run_id or new.destination_id is distinct from old.destination_id
     or new.reviewer_id is distinct from old.reviewer_id or new.payload is distinct from old.payload
     or new.signature is distinct from old.signature or new.created_at is distinct from old.created_at
     or old.revoked_at is not null or new.revoked_at is null then
    raise exception 'immutable_native_review_decision';
  end if;
  new.revoked_at := clock_timestamp();
  return new;
end $$;
revoke all on function public.buffer_native_review_monotonic() from public, anon, authenticated, service_role;
create trigger buffer_native_review_monotonic before update on public.buffer_native_review_decisions
  for each row execute function public.buffer_native_review_monotonic();
