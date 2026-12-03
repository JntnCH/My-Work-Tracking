-- Multi-account Face Verification foundation.
-- Biometric templates and all writes are server-only. Client sessions may read
-- their own profile status and audit history, but cannot read or mutate templates.

create table if not exists public.face_profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  status text not null default 'not_enrolled'
    check (status in ('not_enrolled', 'pending', 'active', 'suspended', 'revoked')),
  consent_version text,
  consented_at timestamptz,
  consent_revoked_at timestamptz,
  enrolled_at timestamptz,
  model_name text,
  model_version text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint face_profiles_consent_check
    check (
      status not in ('pending', 'active')
      or (consent_version is not null and consented_at is not null and consent_revoked_at is null)
    )
);

create table if not exists public.face_templates (
  user_id uuid primary key references auth.users(id) on delete cascade,
  ciphertext bytea not null,
  iv bytea not null,
  auth_tag bytea not null,
  algorithm text not null default 'AES-256-GCM',
  model_name text not null,
  model_version text not null,
  embedding_dimension integer not null check (embedding_dimension > 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.face_challenges (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  challenge_hash text not null unique,
  purpose text not null check (purpose in ('enrollment', 'check_in', 'check_out')),
  challenge_sequence jsonb not null,
  issued_at timestamptz not null default now(),
  expires_at timestamptz not null,
  consumed_at timestamptz,
  created_at timestamptz not null default now(),
  constraint face_challenges_expiry_check check (expires_at > issued_at)
);

create index if not exists face_challenges_user_created_idx
  on public.face_challenges (user_id, created_at desc);

create table if not exists public.face_verification_events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  work_log_id text references public.work_logs(id) on delete set null,
  purpose text not null check (purpose in ('enrollment', 'check_in', 'check_out')),
  result text not null check (result in ('approved', 'rejected', 'error')),
  rejection_reason text,
  similarity_score numeric(8, 6),
  decision_threshold numeric(8, 6),
  liveness_result text not null
    check (liveness_result in ('passed', 'failed', 'not_run', 'error')),
  challenge_id uuid references public.face_challenges(id) on delete set null,
  model_name text,
  model_version text,
  evidence_path text,
  gps jsonb,
  captured_at timestamptz not null,
  created_at timestamptz not null default now()
);

create index if not exists face_events_user_created_idx
  on public.face_verification_events (user_id, created_at desc);
create index if not exists face_events_work_log_idx
  on public.face_verification_events (work_log_id);

alter table public.work_logs
  add column if not exists check_in_face_event_id uuid
    references public.face_verification_events(id) on delete set null,
  add column if not exists check_out_face_event_id uuid
    references public.face_verification_events(id) on delete set null;

alter table public.face_profiles enable row level security;
alter table public.face_templates enable row level security;
alter table public.face_challenges enable row level security;
alter table public.face_verification_events enable row level security;

drop policy if exists face_profiles_owner_read on public.face_profiles;
create policy face_profiles_owner_read on public.face_profiles
  for select to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists face_events_owner_read on public.face_verification_events;
create policy face_events_owner_read on public.face_verification_events
  for select to authenticated
  using ((select auth.uid()) = user_id);

-- No client policies for templates/challenges and no client write policies.
revoke all on public.face_profiles from anon, authenticated;
grant select on public.face_profiles to authenticated;
revoke all on public.face_templates from anon, authenticated;
revoke all on public.face_challenges from anon, authenticated;
revoke all on public.face_verification_events from anon, authenticated;
grant select on public.face_verification_events to authenticated;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'face-evidence',
  'face-evidence',
  false,
  8388608,
  array['image/jpeg', 'image/png', 'video/webm', 'video/mp4']
)
on conflict (id) do update
set public = false,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists face_evidence_owner_read on storage.objects;
create policy face_evidence_owner_read on storage.objects
  for select to authenticated
  using (
    bucket_id = 'face-evidence'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

-- Browser uploads are intentionally disabled. The verification service writes
-- evidence with the Supabase service role after validating the user's JWT.
