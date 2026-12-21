-- Prepared locally only; existing receipts keep their original amount.
alter table public.royalt_payments
  add column vendor_id uuid references public.royalt_vendors(id),
  add column service text,
  add column booking_date date,
  add column origin text,
  add column destination text,
  add column weight numeric check(weight>0 and weight<=99999),
  add column sub_total numeric(14,2) check(sub_total>=0),
  add column extra_charges numeric(14,2) check(extra_charges>=0),
  add column margin numeric(14,2) check(margin>=0),
  add constraint royalt_payment_total_matches check (
    sub_total is null or (
      vendor_id is not null and service is not null and btrim(service)<>''
      and booking_date is not null and origin is not null and btrim(origin)<>''
      and destination is not null and btrim(destination)<>'' and weight is not null
      and extra_charges is not null and margin is not null
      and amount=sub_total+extra_charges+margin
    )
  );
create index royalt_payment_vendor on public.royalt_payments(vendor_id);
