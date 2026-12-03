create table if not exists public.payroll_runs (
  id text primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  start_date date not null,
  end_date date not null,
  gross_pay numeric(12,2) not null default 0 check (gross_pay >= 0),
  existing_deductions numeric(12,2) not null default 0 check (existing_deductions >= 0),
  debt_deductions numeric(12,2) not null default 0 check (debt_deductions >= 0),
  net_pay numeric(12,2) not null default 0 check (net_pay >= 0),
  deductions jsonb not null default '[]'::jsonb,
  status text not null default 'processing' check (status in ('processing', 'completed', 'failed')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists payroll_runs_user_period_idx
  on public.payroll_runs (user_id, start_date desc, end_date desc);

alter table public.payroll_runs enable row level security;

create policy "Users can read own payroll runs"
  on public.payroll_runs for select
  using (auth.uid() = user_id);

create policy "Users can insert own payroll runs"
  on public.payroll_runs for insert
  with check (auth.uid() = user_id);

create policy "Users can update own payroll runs"
  on public.payroll_runs for update
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);
