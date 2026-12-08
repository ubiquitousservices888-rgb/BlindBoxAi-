-- Disposable schema candidate, NOT an applied migration.
-- The primary key is the content-hash/destination claim; never expire or reuse it.
create role blindboxai_native_claim_writer nologin nosuperuser nocreatedb nocreaterole noinherit nobypassrls;
create table public.buffer_native_draft_claims (
  claim_key text primary key check (claim_key ~ '^[a-f0-9]{64}$'),
  identity text not null check (identity ~ '^[a-f0-9]{64}$'),
  observed_post_id text unique check (observed_post_id ~ '^[A-Za-z0-9_-]{1,200}$'),
  confirmed boolean not null default false,
  created_at timestamptz not null default now(),
  check (not confirmed or observed_post_id is not null)
);
alter table public.buffer_native_draft_claims enable row level security;
revoke all on public.buffer_native_draft_claims from public, anon, authenticated, service_role;
grant usage on schema public to blindboxai_native_claim_writer;
grant select on public.buffer_native_draft_claims to service_role;
grant select, insert (claim_key, identity), update (observed_post_id, confirmed)
  on public.buffer_native_draft_claims to blindboxai_native_claim_writer;
create policy native_claim_writer_read on public.buffer_native_draft_claims for select to blindboxai_native_claim_writer using (true);
create policy native_claim_writer_insert on public.buffer_native_draft_claims for insert to blindboxai_native_claim_writer with check (observed_post_id is null and confirmed = false);
create policy native_claim_writer_update on public.buffer_native_draft_claims for update to blindboxai_native_claim_writer using (true) with check (true);
-- The trigger and column grants constrain receipt state transitions. No DELETE
-- or identity mutation is granted. No role membership or credential is created.

-- Prevent receipt replacement or reopening a confirmed claim even if a caller
-- accidentally omits the expected-state filters. No client can change identity.
create function public.buffer_native_draft_immutable() returns trigger
language plpgsql security invoker set search_path = pg_catalog as $$
begin
  if new.claim_key is distinct from old.claim_key or new.identity is distinct from old.identity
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
