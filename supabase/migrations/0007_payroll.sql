-- Kindred Accounting · Phase 8: Payroll journal entries
-- Run this whole file in the Supabase SQL Editor.

create table public.payroll_runs (
  id uuid primary key default gen_random_uuid(),
  pay_date date not null,
  period date not null, -- first of the month the pay date falls in
  totals jsonb not null, -- parsed checks + journal summary
  qbo_journal_id text,
  created_by text not null,
  created_at timestamptz not null default now()
);

alter table public.payroll_runs enable row level security;

create policy "staff read payroll runs"
  on public.payroll_runs
  for select
  to authenticated
  using (public.my_role() in ('admin', 'exec'));

-- Account mapping for the journal entry (single row, edited in the app).
create table public.payroll_settings (
  id boolean primary key default true check (id),
  mapping jsonb not null,
  updated_at timestamptz not null default now()
);

alter table public.payroll_settings enable row level security;

create policy "staff read payroll settings"
  on public.payroll_settings
  for select
  to authenticated
  using (public.my_role() in ('admin', 'exec'));

insert into public.payroll_settings (id, mapping) values (true, '{
  "wages": "Salaries & Benefits:Salaries & wages",
  "housing": "Salaries & Benefits:Clergy Housing",
  "employerTaxes": "Salaries & Benefits:Payroll Taxes",
  "retirement": "Salaries & Benefits:Employee retirement plan",
  "wagesPayable": "Payroll wages and tax to pay:Wages to pay",
  "taxesPayable": "Payroll wages and tax to pay:Payroll tax to pay",
  "retirementPayable": "Payroll wages and tax to pay:Retirement benefits to pay"
}'::jsonb);
