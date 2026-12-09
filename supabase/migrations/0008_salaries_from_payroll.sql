-- Kindred Accounting · Salaries actual from payroll gross pay
-- Run this whole file in the Supabase SQL Editor.
--
-- The sheet's Salaries number is gross pay (salaries / 12 plus hourly gross),
-- not the QuickBooks payroll expense. 'payroll_gross' lines take their actual
-- from the month's payroll runs on the Payroll page.

alter table public.budget_lines drop constraint if exists budget_lines_computed_check;
alter table public.budget_lines add constraint budget_lines_computed_check
  check (computed in ('levy', 'outreach', 'payroll_gross'));

update public.budget_lines
set computed = 'payroll_gross'
where label = 'Salaries'
  and section like 'Salaries & Benefits%';
