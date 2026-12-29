create or replace function public.royalt_profit_loss(p_from date default null,p_to date default null,p_page integer default 0,p_search text default '',p_sort text default 'date_desc')
returns jsonb language sql stable security invoker set search_path='' as $$
with entries as (
 select s.id as shipment_id,s.reference,c.name,concat_ws(' ',s.origin,s.destination,s.service) as details,
 coalesce(p.booking_date,(p.paid_at at time zone 'Asia/Kolkata')::date) as date,
 p.amount as cost,coalesce(p.manual_margin,p.margin) as margin
 from public.royalt_payments p join public.royalt_shipments s on s.id=p.shipment_id
 join public.royalt_customers c on c.id=s.customer_id
 where coalesce(p.manual_margin,p.margin) is not null
), ledger as (
 select *,0::numeric as income from entries
 union all
 select s.id,s.reference,c.name,concat_ws(' ',s.origin,s.destination,s.service),
 coalesce(d.latest,(s.created_at at time zone 'Asia/Kolkata')::date),
 null::numeric,0::numeric,s.total_value
 from public.royalt_shipments s join public.royalt_customers c on c.id=s.customer_id
 left join (select shipment_id,max(date) latest from entries group by shipment_id) d on d.shipment_id=s.id
 where s.receipt_status='received' and s.total_value is not null
), grouped as (
 select shipment_id,reference,name,max(date) as date,coalesce(sum(cost),0) as cost,sum(income) as income,sum(margin) as margin,count(cost) as entry_count,string_agg(distinct details,' ') as details
 from ledger where (p_from is null or date>=p_from) and (p_to is null or date<=p_to)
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
 'rows',coalesce((select jsonb_agg(jsonb_build_object('shipmentId',shipment_id,'reference',reference,'name',name,'date',date,'cost',cost,'income',income,'margin',margin,'entryCount',entry_count) order by position) from page_rows),'[]'::jsonb),
 'total',(select count(*) from matched),
 'summary',jsonb_build_object('income',coalesce((select sum(income) from matched),0),'cost',coalesce((select sum(cost) from matched),0),'margin',coalesce((select sum(margin) from matched),0),'profit',coalesce((select sum(greatest(margin,0)) from matched),0),'loss',coalesce((select sum(greatest(-margin,0)) from matched),0))
);
$$;
revoke all on function public.royalt_profit_loss(date,date,integer,text,text) from public,anon;
grant execute on function public.royalt_profit_loss(date,date,integer,text,text) to authenticated;
