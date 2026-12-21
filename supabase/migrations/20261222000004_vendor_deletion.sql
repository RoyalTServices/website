-- Removing a vendor from active lists preserves references on saved payments.
alter table public.royalt_vendors add column deleted_at timestamptz;
drop index public.royalt_vendor_unique_name;
create unique index royalt_vendor_unique_name on public.royalt_vendors(lower(regexp_replace(btrim(name),'\s+',' ','g'))) where deleted_at is null;
grant update(deleted_at) on public.royalt_vendors to authenticated;
create policy royalt_vendors_archive on public.royalt_vendors for update to authenticated
  using (royalt_private.is_staff()) with check (royalt_private.is_staff());
