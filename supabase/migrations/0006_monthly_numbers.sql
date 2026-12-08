-- Kindred Accounting · Phase 7: Monthly numbers (budget vs actual)
-- Run this whole file in the Supabase SQL Editor.

alter table public.reports drop constraint if exists reports_type_check;
alter table public.reports add constraint reports_type_check
  check (type in ('giving', 'board_numbers', 'monthly_numbers'));

-- =========================================================
-- Budget lines (one row per sheet line, per year)
-- computed: 'levy' / 'outreach' lines get their actuals from the prior
-- month's net giving (3% / 7%), not from the QuickBooks P&L.
-- qbo_account: optional override when the QBO account name differs from
-- the sheet label.
-- =========================================================
create table public.budget_lines (
  id uuid primary key default gen_random_uuid(),
  year integer not null,
  section text not null,
  section_sort integer not null default 0,
  label text not null,
  amount numeric(12, 2) not null default 0,
  qbo_account text,
  computed text check (computed in ('levy', 'outreach')),
  sort integer not null default 0,
  unique (year, section, label)
);

alter table public.budget_lines enable row level security;

create policy "staff read budget lines"
  on public.budget_lines
  for select
  to authenticated
  using (public.my_role() in ('admin', 'exec'));

-- Writes go through the server with the secret key only.

-- =========================================================
-- Seed: 2026 proposed budget (from the Numbers sheet)
-- =========================================================
-- qbo_account on the computed lines points at the matching QBO expense
-- accounts so the app can cross-check the posted payments against the
-- calculated 7% / 3%.
insert into public.budget_lines (year, section, section_sort, label, amount, computed, qbo_account, sort) values
  (2026, 'KIND (10%)', 10, 'Outreach (7%)', 3500.00, 'outreach', 'Outreach', 10),
  (2026, 'KIND (10%)', 10, 'C3 Levy (3%)', 1500.00, 'levy', 'C3 Levy', 20);

insert into public.budget_lines (year, section, section_sort, label, amount, sort) values
  (2026, 'Salaries & Benefits (46%)', 20, 'Salaries', 22200.53, 10),
  (2026, 'Salaries & Benefits (46%)', 20, 'Life Insurance', 0, 20),
  (2026, 'Salaries & Benefits (46%)', 20, 'HSA', 0, 30),
  (2026, 'Salaries & Benefits (46%)', 20, '403B', 723.30, 40),
  (2026, 'Ministry & Operations (26%)', 30, 'Worship', 1000.00, 10),
  (2026, 'Ministry & Operations (26%)', 30, 'Kids', 1400.00, 20),
  (2026, 'Ministry & Operations (26%)', 30, 'Marketing', 500.00, 30),
  (2026, 'Ministry & Operations (26%)', 30, 'Pastoral', 1000.00, 40),
  (2026, 'Ministry & Operations (26%)', 30, 'Guest Services', 1000.00, 50),
  (2026, 'Ministry & Operations (26%)', 30, 'Team Development', 500.00, 60),
  (2026, 'Ministry & Operations (26%)', 30, 'Volunteer Appreciation', 1100.00, 70),
  (2026, 'Ministry & Operations (26%)', 30, 'Guest Speakers', 750.00, 80),
  (2026, 'Ministry & Operations (26%)', 30, 'Conferences', 2200.00, 90),
  (2026, 'Ministry & Operations (26%)', 30, 'Youth', 200.00, 100),
  (2026, 'Ministry & Operations (26%)', 30, 'SIS / Brotherhood', 200.00, 110),
  (2026, 'Ministry & Operations (26%)', 30, 'Groups', 150.00, 120),
  (2026, 'Ministry & Operations (26%)', 30, 'Dinner Parties', 100.00, 130),
  (2026, 'Ministry & Operations (26%)', 30, 'Admin', 2800.00, 140),
  (2026, 'Facilities (18%)', 40, 'Tocoi Rental', 5440.00, 10),
  (2026, 'Facilities (18%)', 40, 'Sunday Service Security', 829.00, 20),
  (2026, 'Facilities (18%)', 40, 'Church Office Rent', 2557.00, 30),
  (2026, 'Facilities (18%)', 40, 'Church Office Utilities', 350.00, 40);
