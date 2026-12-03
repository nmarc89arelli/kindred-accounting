-- Kindred Accounting · Phase 5: Google Drive connection + report save log
-- Run this whole file in the Supabase SQL Editor after 0004.

-- Single-row encrypted Google OAuth connection (mirrors qbo_connection).
create table public.google_connection (
  id integer primary key default 1 check (id = 1), -- single row
  google_email text,
  access_token_enc text not null,
  refresh_token_enc text not null,
  access_expires_at timestamptz not null,
  scope text not null,
  connected_by text not null,
  connected_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.google_connection enable row level security;
-- No policies: encrypted tokens are reachable only through the server with
-- the secret key. Status is surfaced server-side; no client selects this table.

-- Record of each report saved to Drive, so the report page can show the link
-- and we don't re-derive it. One row per (report, drive file); re-saving the
-- same report updates the same Drive file, so we upsert on report_id.
create table public.report_drive_files (
  report_id uuid primary key references public.reports(id) on delete cascade,
  drive_file_id text not null,
  web_view_link text not null,
  folder_id text not null,
  saved_by text not null,
  saved_at timestamptz not null default now()
);

alter table public.report_drive_files enable row level security;
-- Surfaced server-side only, consistent with reports' existing access model.
