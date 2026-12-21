-- Local preparation only; this migration has not been applied remotely.
alter table public.royalt_payments add column updated_at timestamptz not null default now();
