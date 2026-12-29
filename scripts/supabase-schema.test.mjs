import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
import {invoiceCalculation} from '../invoice-math.js';
import {seller as billingSeller,input as billingInput} from './fixtures/billing.mjs';
const migration=await fs.readFile(new URL('../supabase/migrations/20261013194907_royal_t_backend.sql',import.meta.url),'utf8');
async function database() {
  const db=new PGlite();
  await db.exec(`create role anon;create role authenticated;create role service_role bypassrls;
    create schema auth;create schema storage;
    create table auth.users(id uuid primary key);
    create table auth.sessions(id uuid primary key,user_id uuid references auth.users(id));
    create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.uid',true),'')::uuid$$;
    create function auth.jwt() returns jsonb language sql stable as $$select coalesce(nullif(current_setting('request.jwt',true),''),'{}')::jsonb$$;
    grant usage on schema auth to authenticated, service_role;grant execute on all functions in schema auth to authenticated, service_role;
    create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
    create table storage.objects(id uuid primary key default gen_random_uuid(),bucket_id text,name text);alter table storage.objects enable row level security;
    grant usage on schema storage to authenticated, service_role;grant select on storage.objects to authenticated;grant all on all tables in schema storage to service_role;`);
  await db.exec(migration);await db.exec(await fs.readFile(new URL('../supabase/migrations/20261013203918_backend_security.sql',import.meta.url),'utf8'));await db.exec(await fs.readFile(new URL('../supabase/migrations/20261016142434_rate_lists.sql',import.meta.url),'utf8'));await db.exec(await fs.readFile(new URL('../supabase/migrations/20261017065608_billing.sql',import.meta.url),'utf8'));return db;
}

test('vendor/payment migrations enforce staff access, unique vendors and calculated payment totals',async()=>{
  const db=await database();try{
    await db.exec(await fs.readFile(new URL('../supabase/migrations/20261222000000_vendors.sql',import.meta.url),'utf8'));
    await db.exec(await fs.readFile(new URL('../supabase/migrations/20261222000001_payment_details.sql',import.meta.url),'utf8'));
    await db.exec(await fs.readFile(new URL('../supabase/migrations/20261222000002_payment_edits.sql',import.meta.url),'utf8'));
    await db.exec(await fs.readFile(new URL('../supabase/migrations/20261222000003_payment_comments.sql',import.meta.url),'utf8'));
    await db.exec(await fs.readFile(new URL('../supabase/migrations/20261222000004_vendor_deletion.sql',import.meta.url),'utf8'));
    const staff='33333333-3333-4333-8333-333333333333';
    await db.query('insert into auth.users(id) values($1)',[staff]);
    await db.query("insert into public.royalt_staff_profiles(id,email,role) values($1,'vendor-staff@example.com','staff')",[staff]);
    const session='55555555-5555-4555-8555-555555555555';
    await db.query('insert into auth.sessions(id,user_id) values($1,$2)',[session,staff]);
    await db.query("select set_config('request.jwt',$1,false)",[JSON.stringify({session_id:session})]);
    await db.exec(`set role authenticated;select set_config('request.uid','${staff}',false);`);
    await db.query('insert into public.royalt_vendors(name,created_by) values($1,$2)',['DHL Express',staff]);
    assert.equal((await db.query('select name from public.royalt_vendors')).rows[0].name,'DHL Express');
    await assert.rejects(db.query('insert into public.royalt_vendors(name,created_by) values($1,$2)',[' dhl  express ',staff]),/unique/i);
    await assert.rejects(db.query('insert into public.royalt_vendors(name,created_by) values($1,$2)',['UPS','44444444-4444-4444-8444-444444444444']),/row-level security/i);
    const vendor=(await db.query('select id from public.royalt_vendors')).rows[0].id;
    const customer=(await db.query("insert into public.royalt_customers(name) values('Payment customer') returning id")).rows[0].id;
    const shipment=(await db.query("insert into public.royalt_shipments(reference,customer_id) values('RT-PAYMENT-TEST',$1) returning id",[customer])).rows[0].id;
    const paymentSql="insert into public.royalt_payments(shipment_id,vendor_id,service,booking_date,origin,destination,weight,sub_total,extra_charges,margin,amount,method) values($1,$2,'Express','2026-12-22','Hyderabad','London',2.5,100.10,0.20,5.70,$3,'UPI')";
    await db.query(paymentSql,[shipment,vendor,106]);
    const revised=await db.query('update public.royalt_payments set sub_total=120,extra_charges=5,margin=10,amount=135,updated_at=now() where shipment_id=$1 returning amount,updated_at',[shipment]);
    assert.equal(Number(revised.rows[0].amount),135);assert.ok(revised.rows[0].updated_at);
    await db.query("update public.royalt_payments set status='pending',comment='Payment note' where shipment_id=$1",[shipment]);
    assert.equal((await db.query('select comment from public.royalt_payments where shipment_id=$1',[shipment])).rows[0].comment,'Payment note');
    await assert.rejects(db.query('update public.royalt_payments set comment=$1 where shipment_id=$2',['x'.repeat(3001),shipment]),/check constraint/i);
    await assert.rejects(db.query('update public.royalt_payments set amount=999 where shipment_id=$1',[shipment]),/check constraint/i);
    await assert.rejects(db.query(paymentSql,[shipment,vendor,999]),/check constraint/i);
    await db.query("insert into public.royalt_payments(shipment_id,amount,method) values($1,25,'Cash')",[shipment]);
    await db.query('update public.royalt_vendors set deleted_at=now() where id=$1',[vendor]);
    assert.equal((await db.query('select count(*) as total from public.royalt_payments where vendor_id=$1',[vendor])).rows[0].total,1);
    await db.query('insert into public.royalt_vendors(name,created_by) values($1,$2)',['DHL Express',staff]);
    await db.exec("select set_config('request.uid','',false)");
    assert.equal((await db.query('select * from public.royalt_vendors')).rows.length,0);
    await assert.rejects(db.query("insert into public.royalt_vendors(name) values('Forbidden')"),/row-level security/i);
    await db.exec('reset role;set role anon');await assert.rejects(db.query('select * from public.royalt_vendors'),/permission denied/i);
  }finally{await db.close();}
});

test('shipment accounting migration preserves old declared values, calculates totals and protects receipt/report access',async()=>{
  const db=await database();try{
    for(const name of ['20261222000000_vendors.sql','20261222000001_payment_details.sql','20261222000002_payment_edits.sql','20261222000003_payment_comments.sql','20261222000004_vendor_deletion.sql'])await db.exec(await fs.readFile(new URL('../supabase/migrations/'+name,import.meta.url),'utf8'));
    const customer=(await db.query("insert into public.royalt_customers(name) values('Preserved customer') returning id")).rows[0].id;
    const old=(await db.query("insert into public.royalt_shipments(reference,customer_id,weight,declared_value) values('RT-OLD',$1,2,1234) returning id",[customer])).rows[0].id;
    await db.exec(await fs.readFile(new URL('../supabase/migrations/20261223201703_shipment_receipts_profit_loss.sql',import.meta.url),'utf8'));
    await db.exec(await fs.readFile(new URL('../supabase/migrations/20261226000000_receipt_uploads_payment_charges.sql',import.meta.url),'utf8'));
    await db.exec(await fs.readFile(new URL('../supabase/migrations/20261230000000_receipt_income.sql',import.meta.url),'utf8'));
    await db.exec(await fs.readFile(new URL('../supabase/migrations/20261230000001_delete_shipment.sql',import.meta.url),'utf8'));
    const preserved=(await db.query('select declared_value,per_kg,total_value,receipt_status from public.royalt_shipments where id=$1',[old])).rows[0];assert.equal(Number(preserved.declared_value),1234);assert.equal(preserved.per_kg,null);assert.equal(preserved.total_value,null);assert.equal(preserved.receipt_status,'pending');
    const staff='33333333-3333-4333-8333-333333333333',session='55555555-5555-4555-8555-555555555555';
    await db.query('insert into auth.users(id) values($1)',[staff]);await db.query('insert into auth.sessions(id,user_id) values($1,$2)',[session,staff]);await db.query("insert into public.royalt_staff_profiles(id,email,role) values($1,'accounting@example.com','staff')",[staff]);
    const created=(await db.query("insert into public.royalt_shipments(reference,customer_id,weight,legacy_data) values('RT-PRICED',$1,2.555,'{\"perKg\":100.10}') returning id,total_value,updated_at",[customer])).rows[0];assert.equal(Number(created.total_value),255.76);
    await db.query("select set_config('request.uid',$1,false)",[staff]);await db.query("select set_config('request.jwt',$1,false)",[JSON.stringify({session_id:session})]);await db.exec('set role authenticated');
    const changed=await db.query('select public.royalt_update_shipment($1,$2,$3::jsonb) as changed',[created.id,created.updated_at,{per_kg:500,weight:2}]);assert.equal(changed.rows[0].changed,true);
    assert.equal(Number((await db.query('select total_value from public.royalt_shipments where id=$1',[created.id])).rows[0].total_value),1000);
    await db.query("update public.royalt_shipments set receipt_status='received' where id=$1",[created.id]);
    await db.query("insert into public.royalt_payments(shipment_id,amount,method,accounting_mode,manual_margin,shipment_total,per_kg,weight,booking_date) values($1,800,'UPI',true,-25,1000,500,2,'2026-12-23')",[created.id]);
    const payment=(await db.query('select difference_amount from public.royalt_payments where shipment_id=$1',[created.id])).rows[0];assert.equal(Number(payment.difference_amount),200);
    const added=(await db.query("insert into public.royalt_payments(shipment_id,amount,method,accounting_mode,calculated_margin,manual_margin,shipment_total,per_kg,weight,booking_date,sub_total,extra_charges,customer_extra_charges,vendor_name) values($1,850,'UPI',true,true,250,1000,500,2,'2026-12-23',800,50,100,'Courier vendor') returning id,difference_amount",[created.id])).rows[0];
    assert.equal(Number(added.difference_amount),250);
    assert.equal((await db.query('select public.royalt_profit_loss() as report')).rows[0].report.summary.income,1000);
    await assert.rejects(db.query('update public.royalt_payments set manual_margin=999 where id=$1',[added.id]),/royalt_calculated_payment_matches/);
    await db.exec('reset role');await db.query('delete from public.royalt_payments where id=$1',[added.id]);await db.exec('set role authenticated');
    const report=(await db.query("select public.royalt_profit_loss('2026-12-23','2026-12-23',0) as report")).rows[0].report;assert.equal(report.summary.income,1000);assert.equal(report.summary.cost,800);assert.equal(report.rows[0].cost,800);assert.equal(report.summary.margin,-25);assert.equal(report.rows[0].reference,'RT-PRICED');assert.equal(report.summary.loss,25);assert.equal((await db.query("select public.royalt_profit_loss(null,null,0,'rt-priced','margin_desc') as report")).rows[0].report.total,1);assert.equal((await db.query("select public.royalt_profit_loss(null,null,0,'no-match','margin_desc') as report")).rows[0].report.summary.cost,0);
    assert.equal((await db.query("select public.royalt_profit_loss('2026-12-24',null,0) as report")).rows[0].report.total,0);
    const remove=async()=> (await db.query('select public.royalt_delete_shipment(id,reference,updated_at) as outcome from public.royalt_shipments where id=$1',[created.id])).rows[0].outcome;
    await assert.rejects(remove(),/Administrator required/);
    await db.exec("reset role;update public.royalt_staff_profiles set role='admin';set role authenticated");
    assert.equal((await db.query("select public.royalt_delete_shipment($1,'wrong',now()) as outcome",[created.id])).rows[0].outcome,'stale');
    await db.query("insert into public.royalt_tracking_events(shipment_id,event_key,status) values($1,'one','pending')",[created.id]);
    await db.query("insert into public.royalt_enquiries(shipment_id,reference,customer_id,type) values($1,'RT-PRICED',$2,'booking')",[created.id,customer]);
    const path=created.id+'/'+session+'.jpg';
    const doc=(await db.query("insert into public.royalt_documents(shipment_id,object_path,file_name,content_type,size_bytes,kind) values($1,$2,'proof.jpg','image/jpeg',9,'receipt') returning id",[created.id,path])).rows[0];
    await db.query("update public.royalt_shipments set receipt_document_id=$1 where id=$2",[doc.id,created.id]);
    assert.equal(await remove(),'deleted');
    for(const table of ['tracking_events','documents','payments','enquiries','activity'])assert.equal((await db.query('select * from public.royalt_'+table+' where shipment_id=$1',[created.id])).rows.length,0);
    assert.equal((await db.query('select public.royalt_profit_loss() as report')).rows[0].report.total,0);
    await db.exec('reset role');
    assert.equal((await db.query('select object_path from public.royalt_file_cleanup')).rows[0].object_path,path);
    await db.query("insert into public.royalt_invoices(shipment_id,invoice_number,financial_year,issued_date,buyer_name,booking_reference,total_paise,snapshot,issued_by) values($1,'TEST/1','2026-27',current_date,'Test','RT-OLD',100,'{}',$2)",[old,staff]);
    await db.exec('set role authenticated');
    assert.equal((await db.query('select public.royalt_delete_shipment(id,reference,updated_at) as outcome from public.royalt_shipments where id=$1',[old])).rows[0].outcome,'invoiced');
    await db.exec("select set_config('request.uid','',false)");assert.equal((await db.query('select public.royalt_profit_loss(null,null,0) as report')).rows[0].report.total,0);
    await db.exec('reset role;set role anon');await assert.rejects(db.query('select public.royalt_profit_loss(null,null,0)'),/permission denied/i);
  }finally{await db.close();}
});

test('invoice issue uses confirmed bookings, immutable snapshots, one number per booking and private tables',async()=>{
  const db=await database();try{
    const staff='33333333-3333-4333-8333-333333333333';
    await db.query('insert into auth.users(id) values($1)',[staff]);
    await db.query("insert into public.royalt_staff_profiles(id,email,role) values($1,'test@example.com','staff')",[staff]);
    const customer=(await db.query("insert into public.royalt_customers(name) values('Test Customer') returning id")).rows[0].id;
    const shipment=(await db.query("insert into public.royalt_shipments(reference,customer_id,booking_status) values('RT-INVOICE-TEST',$1,'new') returning id,updated_at",[customer])).rows[0];
    const settings=(await db.query('update public.royalt_business_settings set details=$1 returning updated_at',[billingSeller])).rows[0];
    const snapshot=invoiceCalculation(billingInput,billingSeller);snapshot.booking={reference:'RT-INVOICE-TEST',service:'Courier'};
    const issue='select public.royalt_issue_invoice($1,$2,$3,$4::jsonb,$5) as invoice',args=[shipment.id,shipment.updated_at,settings.updated_at,snapshot,staff];
    await db.exec('set role service_role');await assert.rejects(db.query(issue,args),/Confirm booking/);
    assert.equal((await db.query('select count(*)::int n from public.royalt_invoices')).rows[0].n,0);
    await db.exec('reset role');await db.query("update public.royalt_shipments set booking_status='confirmed' where id=$1",[shipment.id]);
    const updated=(await db.query('select updated_at from public.royalt_shipments where id=$1',[shipment.id])).rows[0].updated_at;args[1]=updated;
    await db.exec('set role service_role');const first=(await db.query(issue,args)).rows[0].invoice;
    assert.match(first.invoice_number,/^RTC\/\d{2}-\d{2}\/00001$/);assert.ok(first.invoice_number.length<=16);assert.equal(first.total_paise,11800);
    assert.deepEqual((await db.query(issue,args)).rows[0].invoice,first);
    assert.equal((await db.query('select count(*)::int n from public.royalt_invoices')).rows[0].n,1);
    await assert.rejects(db.query("update public.royalt_invoices set buyer_name='Changed'"),/permission denied/);
    await db.exec('reset role');const second=(await db.query("insert into public.royalt_shipments(reference,customer_id,booking_status) values('RT-INVOICE-SECOND',$1,'confirmed') returning id,updated_at",[customer])).rows[0];
    await db.exec('set role service_role');await assert.rejects(db.query(issue,[second.id,second.updated_at,'2000-01-01T00:00:00Z',snapshot,staff]),/Billing details changed/);
    const next=(await db.query(issue,[second.id,second.updated_at,settings.updated_at,snapshot,staff])).rows[0].invoice;assert.match(next.invoice_number,/\/00002$/);
    await db.exec('reset role');await assert.rejects(db.query("delete from public.royalt_invoices"),/cannot be edited or deleted/);
    await db.query("update public.royalt_business_settings set details=jsonb_set(details,'{businessName}','\"New name\"')");
    assert.equal((await db.query('select snapshot from public.royalt_invoices')).rows[0].snapshot.seller.businessName,billingSeller.businessName);
    await db.exec('set role authenticated');await assert.rejects(db.query('select * from public.royalt_business_settings'),/permission denied/);await assert.rejects(db.query('select * from public.royalt_invoices'),/permission denied/);await assert.rejects(db.query(issue,args),/permission denied/);
  }finally{await db.close();}
});

test('price publication is serialized and private bucket/publication controls are service-only',async()=>{
  const db=await database();try{
    assert.equal((await db.query("select public from storage.buckets where id='royalt-rate-lists'")).rows[0].public,false);
    await db.exec('set role service_role');
    const token='11111111-1111-4111-8111-111111111111',other='22222222-2222-4222-8222-222222222222';
    assert.equal((await db.query('select public.royalt_claim_rate_upload($1::uuid) as ok',[token])).rows[0].ok,true);
    assert.equal((await db.query('select public.royalt_claim_rate_upload($1::uuid) as ok',[other])).rows[0].ok,false);
    await assert.rejects(db.query("select public.royalt_publish_rates($1::uuid,'test.xlsx',null)",[other]));
    await db.query("select public.royalt_publish_rates($1::uuid,'test.xlsx',null)",[token]);
    assert.equal((await db.query('select active_path from public.royalt_rate_state')).rows[0].active_path,'test.xlsx');
    await db.query('select public.royalt_release_rate_upload($1::uuid)',[token]);
    await db.exec('set role authenticated');
    await assert.rejects(db.query('select * from public.royalt_rate_state'));
    await assert.rejects(db.query('select public.royalt_claim_rate_upload($1::uuid)',[other]));
  }finally{await db.close();}
});
test('migration executes in PostgreSQL; public intake is atomic and retries keep one reference',async()=>{
  const db=await database();try {
    await db.exec('set role service_role');
    const params=[{name:'Example customer',email:'customer@example.com'}, {type:'pickup',message:'Parcel',weight:1,destination:'Hyderabad',date:'2026-10-15'},'RT-20261014-1234567890ABCDEF','11111111-1111-4111-8111-111111111111'];
    const query='select public.royalt_submit_request($1::jsonb,$2::jsonb,$3,$4::uuid) as reference';
    assert.equal((await db.query(query,params)).rows[0].reference,params[2]);
    assert.equal((await db.query(query,[...params.slice(0,2),'different-ref',params[3]])).rows[0].reference,params[2]);
    assert.equal((await db.query('select count(*)::int as n from public.royalt_shipments')).rows[0].n,1);
    assert.equal((await db.query('select count(*)::int as n from public.royalt_customers')).rows[0].n,1);
    const id=(await db.query('select id from public.royalt_shipments')).rows[0].id;
    const event={partner:'DHL',key:'event-one',status:'delivered',description:'Delivered',timestamp:'2026-10-15T10:00:00Z',location:'Hyderabad'};
    const update='select public.royalt_apply_tracking($1::uuid,$2,$3::date,$4::timestamptz,$5::jsonb)';
    await db.query(update,[id,'delivered',null,event.timestamp,[event]]);await db.query(update,[id,'delivered',null,event.timestamp,[event]]);
    assert.equal((await db.query('select count(*)::int as n from public.royalt_tracking_events')).rows[0].n,1);
    assert.equal((await db.query('select booking_status from public.royalt_shipments')).rows[0].booking_status,'completed');
    assert.equal((await db.query("select public.royalt_rate_limit('test',1,60) as allowed")).rows[0].allowed,true);
    assert.equal((await db.query("select public.royalt_rate_limit('test',1,60) as allowed")).rows[0].allowed,false);
    assert.equal((await db.query('select public.royalt_claim_sync() as claimed')).rows[0].claimed,true);
    assert.equal((await db.query('select public.royalt_claim_sync() as claimed')).rows[0].claimed,false);
    await db.query('select public.royalt_release_sync()');
  } finally {await db.close();}
});
test('RLS blocks public/nonstaff access and role escalation; revoked sessions lose business access',async()=>{
  const db=await database();const staff='22222222-2222-4222-8222-222222222222',outsider='33333333-3333-4333-8333-333333333333',session='44444444-4444-4444-8444-444444444444';
  try {
    await db.query('insert into auth.users(id) values($1),($2)',[staff,outsider]);await db.query('insert into auth.sessions(id,user_id) values($1,$2)',[session,staff]);
    await db.query("insert into public.royalt_staff_profiles(id,email,role) values($1,'staff@example.com','staff')",[staff]);
    await db.query("insert into public.royalt_customers(name) values('Private customer')");
    await db.exec('set role anon');await assert.rejects(db.query('select * from public.royalt_customers'),/permission denied/);await assert.rejects(db.query("select public.royalt_rate_limit('key',1,1)"),/permission denied/);
    await db.exec('reset role');await db.query("select set_config('request.uid',$1,false)",[outsider]);await db.exec('set role authenticated');
    assert.equal((await db.query('select * from public.royalt_customers')).rows.length,0);
    await assert.rejects(db.query("insert into public.royalt_staff_profiles(id,email,role) values($1,'x@example.com','admin')",[outsider]),/permission denied/);
    await db.exec('reset role');await db.query("select set_config('request.uid',$1,false)",[staff]);await db.query("select set_config('request.jwt',$1,false)",[JSON.stringify({session_id:session})]);await db.exec('set role authenticated');
    assert.equal((await db.query('select public.royalt_staff_access() as active')).rows[0].active,true);
    assert.equal((await db.query('select * from public.royalt_customers')).rows.length,1);
    await assert.rejects(db.query("update public.royalt_staff_profiles set role='admin' where id=$1",[staff]),/permission denied/);
    const customer=(await db.query('select id from public.royalt_customers')).rows[0].id;
    const enquiry=(await db.query("insert into public.royalt_enquiries(reference,customer_id,type,payload) values('RT-20261014-ABCDEF1234567890',$1,'quotation','{\"weight\":2,\"message\":\"Parcel\"}') returning id",[customer])).rows[0].id;
    const shipment=(await db.query('select public.royalt_convert_enquiry($1) as id',[enquiry])).rows[0].id;
    assert.equal((await db.query('select public.royalt_convert_enquiry($1) as id',[enquiry])).rows[0].id,shipment);
    const current=(await db.query('select updated_at from public.royalt_shipments where id=$1',[shipment])).rows[0].updated_at;
    assert.equal((await db.query('select public.royalt_update_shipment($1,$2,$3) as changed',[shipment,current,{selling_price:100,reference:'attempted-change'}])).rows[0].changed,true);
    assert.equal((await db.query('select reference from public.royalt_shipments where id=$1',[shipment])).rows[0].reference,'RT-20261014-ABCDEF1234567890');
    assert.equal((await db.query('select public.royalt_update_shipment($1,$2,$3) as changed',[shipment,'2000-01-01T00:00:00Z',{selling_price:1}])).rows[0].changed,false);
    assert.equal((await db.query('select count(*)::int as n from public.royalt_activity where shipment_id=$1',[shipment])).rows[0].n,2);
    await db.exec('reset role');await db.query('delete from auth.sessions where id=$1',[session]);await db.exec('set role authenticated');
    assert.equal((await db.query('select public.royalt_staff_access() as active')).rows[0].active,false);
    assert.equal((await db.query('select * from public.royalt_customers')).rows.length,0);
    await assert.rejects(db.query("insert into storage.objects(bucket_id,name) values('royalt-documents','unauthorized.pdf')"),/permission denied/);
  } finally {await db.close();}
});
