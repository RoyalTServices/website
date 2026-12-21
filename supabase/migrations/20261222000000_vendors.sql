-- Prepared locally only. Apply through the normal migration workflow when authorized.
create table public.royalt_vendors (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(btrim(name)) between 1 and 150),
  created_at timestamptz not null default now(),
  created_by uuid references auth.users(id)
);
create unique index royalt_vendor_unique_name on public.royalt_vendors(lower(regexp_replace(btrim(name),'\s+',' ','g')));
alter table public.royalt_vendors enable row level security;
revoke all on public.royalt_vendors from anon, authenticated;
grant select, insert on public.royalt_vendors to authenticated;
grant all on public.royalt_vendors to service_role;
create policy royalt_vendors_read on public.royalt_vendors for select to authenticated
  using (royalt_private.is_staff());
create policy royalt_vendors_insert on public.royalt_vendors for insert to authenticated
  with check (royalt_private.is_staff() and created_by=auth.uid());
