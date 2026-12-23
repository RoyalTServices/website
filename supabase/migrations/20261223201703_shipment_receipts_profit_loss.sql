-- Additive local migration. Existing declared values and payment entries are preserved.
alter table public.royalt_shipments
  add column per_kg numeric(14,2) check(per_kg>=0 and per_kg<=99999999),
  add column total_value numeric(14,2) generated always as (round(per_kg*weight,2)) stored check(total_value<=99999999),
  add column receipt_status text not null default 'pending' check(receipt_status in ('received','pending'));
create or replace function royalt_private.shipment_per_kg() returns trigger language plpgsql security invoker set search_path='' as $$ begin
  new.per_kg=coalesce(new.per_kg,nullif(new.legacy_data->>'perKg','')::numeric);return new;
end $$;
revoke all on function royalt_private.shipment_per_kg() from public,anon,authenticated;
create trigger royalt_shipment_per_kg before insert on public.royalt_shipments for each row execute function royalt_private.shipment_per_kg();
alter table public.royalt_payments
  add column accounting_mode boolean not null default false,
  add column manual_margin numeric(14,2) check(abs(manual_margin)<=99999999),
  add column shipment_total numeric(14,2),
  add column per_kg numeric(14,2),
  add column difference_amount numeric(14,2) generated always as (shipment_total-amount) stored;
alter table public.royalt_payments drop constraint royalt_payment_total_matches;
alter table public.royalt_payments add constraint royalt_payment_total_matches check(accounting_mode or sub_total is null or (
 vendor_id is not null and service is not null and btrim(service)<>'' and booking_date is not null
 and origin is not null and btrim(origin)<>'' and destination is not null and btrim(destination)<>''
 and weight is not null and extra_charges is not null and margin is not null and amount=sub_total+extra_charges+margin));
alter table public.royalt_payments add constraint royalt_accounting_payment_valid check(not accounting_mode or (
 manual_margin is not null and shipment_total is not null and per_kg is not null and weight is not null and booking_date is not null));
create index royalt_payment_booking_date on public.royalt_payments(booking_date);

create or replace function public.royalt_update_shipment(p_id uuid,p_expected timestamptz,p_patch jsonb) returns boolean
language plpgsql security invoker set search_path='' as $$ declare old public.royalt_shipments;new public.royalt_shipments;patch jsonb;begin
  select * into old from public.royalt_shipments where id=p_id for update;
  if old.id is null or (p_expected is not null and old.updated_at<>p_expected) then return false;end if;
  select coalesce(jsonb_object_agg(key,value),'{}') into patch from jsonb_each(p_patch)
    where key=any(array['per_kg','service','package_description','packages','booking_status','pickup_date','courier_partner','external_tracking_number','staff_notes','shipping_cost','selling_price','declared_value','weight','estimated_delivery','tracking_status','sender','receiver','dimensions','origin','destination','delivered_at','next_tracking_sync']);
  select * into new from jsonb_populate_record(null::public.royalt_shipments,to_jsonb(old)||patch);
  update public.royalt_shipments set per_kg=new.per_kg,service=new.service,package_description=new.package_description,packages=new.packages,booking_status=new.booking_status,pickup_date=new.pickup_date,courier_partner=new.courier_partner,external_tracking_number=new.external_tracking_number,staff_notes=new.staff_notes,shipping_cost=new.shipping_cost,selling_price=new.selling_price,declared_value=new.declared_value,weight=new.weight,estimated_delivery=new.estimated_delivery,tracking_status=new.tracking_status,sender=new.sender,receiver=new.receiver,dimensions=new.dimensions,origin=new.origin,destination=new.destination,delivered_at=new.delivered_at,next_tracking_sync=new.next_tracking_sync,updated_at=now() where id=p_id;
  insert into public.royalt_activity(shipment_id,message,actor) values(p_id,'Shipment details updated',auth.uid());return true;
end $$;

create or replace function public.royalt_profit_loss(p_from date default null,p_to date default null,p_page integer default 0,p_search text default '',p_sort text default 'date_desc')
returns jsonb language sql stable security invoker set search_path='' as $$
with entries as (
 select s.id as shipment_id,s.reference,c.name,concat_ws(' ',s.origin,s.destination,s.service) as details,
 coalesce(p.booking_date,(p.paid_at at time zone 'Asia/Kolkata')::date) as date,
 p.amount as cost,coalesce(p.manual_margin,p.margin) as margin
 from public.royalt_payments p join public.royalt_shipments s on s.id=p.shipment_id
 join public.royalt_customers c on c.id=s.customer_id
 where coalesce(p.manual_margin,p.margin) is not null
), grouped as (
 select shipment_id,reference,name,max(date) as date,sum(cost) as cost,sum(margin) as margin,count(*) as entry_count,string_agg(distinct details,' ') as details
 from entries where (p_from is null or date>=p_from) and (p_to is null or date<=p_to)
 group by shipment_id,reference,name
), matched as (
 select * from grouped where strpos(lower(concat_ws(' ',reference,name,details,date,cost,margin,entry_count)),lower(left(trim(coalesce(p_search,'')),200)))>0
), ordered as (
 select *,row_number() over(order by
 case when p_sort='margin_desc' then margin end desc,
 case when p_sort='margin_asc' then margin end asc,
 case when p_sort='cost_desc' then cost end desc,
 case when p_sort='cost_asc' then cost end asc,
 case when p_sort='date_asc' then date end asc,
 date desc,reference) as position from matched
), page_rows as (select * from ordered order by position limit 50 offset greatest(0,least(10000,p_page))*50)
select jsonb_build_object(
 'rows',coalesce((select jsonb_agg(jsonb_build_object('shipmentId',shipment_id,'reference',reference,'name',name,'date',date,'cost',cost,'margin',margin,'entryCount',entry_count) order by position) from page_rows),'[]'::jsonb),
 'total',(select count(*) from matched),
 'summary',jsonb_build_object('cost',coalesce((select sum(cost) from matched),0),'margin',coalesce((select sum(margin) from matched),0),'profit',coalesce((select sum(greatest(margin,0)) from matched),0),'loss',coalesce((select sum(greatest(-margin,0)) from matched),0))
);
$$;
revoke all on function public.royalt_profit_loss(date,date,integer,text,text) from public,anon;
grant execute on function public.royalt_profit_loss(date,date,integer,text,text) to authenticated;
