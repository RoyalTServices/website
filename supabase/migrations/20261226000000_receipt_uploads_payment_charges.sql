alter table public.royalt_payments
  add column vendor_name text not null default '' check(char_length(vendor_name)<=150),
  add column customer_extra_charges numeric(14,2) not null default 0 check(customer_extra_charges>=0),
  add column calculated_margin boolean not null default false;
alter table public.royalt_payments drop column difference_amount;
alter table public.royalt_payments add column difference_amount numeric(14,2)
  generated always as (shipment_total + case when calculated_margin then customer_extra_charges else 0 end - amount) stored;
alter table public.royalt_payments add constraint royalt_calculated_payment_matches check (
  not calculated_margin or (accounting_mode and sub_total is not null and extra_charges is not null
    and amount=sub_total+extra_charges and manual_margin=shipment_total+customer_extra_charges-amount));
alter table public.royalt_shipments
  add column receipt_reference text not null default '' check(char_length(receipt_reference)<=150),
  add column receipt_document_id uuid references public.royalt_documents(id);
alter table public.royalt_documents drop constraint royalt_documents_content_type_check;
alter table public.royalt_documents add constraint royalt_documents_content_type_check
  check(content_type in ('application/pdf','image/jpeg','image/png'));
alter table public.royalt_documents drop constraint royalt_documents_kind_check;
alter table public.royalt_documents add constraint royalt_documents_kind_check
  check(kind in ('label','invoice','pickup','pod','other','receipt'));
alter table public.royalt_documents add constraint royalt_receipt_image_only
  check(content_type='application/pdf' or kind='receipt');
update storage.buckets set allowed_mime_types=array['application/pdf','image/jpeg','image/png']
  where id='royalt-documents';
