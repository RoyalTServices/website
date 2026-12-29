-- Database changes commit together. Storage removal is retried after commit.
create table public.royalt_file_cleanup (
  object_path text primary key,
  queued_at timestamptz not null default now()
);
alter table public.royalt_file_cleanup enable row level security;
revoke all on public.royalt_file_cleanup from public,anon,authenticated;
grant select,delete on public.royalt_file_cleanup to service_role;

create function public.royalt_delete_shipment(p_id uuid,p_reference text,p_updated timestamptz)
returns text language plpgsql security definer set search_path='' as $$
declare shipment public.royalt_shipments;
begin
  if not royalt_private.is_staff('admin') then raise exception 'Administrator required' using errcode='42501'; end if;
  select * into shipment from public.royalt_shipments where id=p_id for update;
  if not found or shipment.reference is distinct from p_reference or shipment.updated_at is distinct from p_updated then return 'stale'; end if;
  if exists(select 1 from public.royalt_invoices where shipment_id=p_id) then return 'invoiced'; end if;

  perform 1 from public.royalt_documents where shipment_id=p_id for update;
  if exists(select 1 from public.royalt_documents where shipment_id=p_id and
     object_path !~ ('^'||p_id::text||'/[0-9a-f-]{36}[.](pdf|png|jpg)$')) then return 'invalid_path'; end if;
  insert into public.royalt_file_cleanup(object_path)
    select object_path from public.royalt_documents where shipment_id=p_id;
  update public.royalt_shipments set receipt_document_id=null where id=p_id;
  delete from public.royalt_documents where shipment_id=p_id;
  delete from public.royalt_tracking_events where shipment_id=p_id;
  delete from public.royalt_payments where shipment_id=p_id;
  delete from public.royalt_activity where shipment_id=p_id or enquiry_id in
    (select id from public.royalt_enquiries where shipment_id=p_id);
  delete from public.royalt_enquiries where shipment_id=p_id;
  delete from public.royalt_shipments where id=p_id;
  return 'deleted';
end;
$$;
revoke all on function public.royalt_delete_shipment(uuid,text,timestamptz) from public,anon;
grant execute on function public.royalt_delete_shipment(uuid,text,timestamptz) to authenticated;
