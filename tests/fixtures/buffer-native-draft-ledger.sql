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
