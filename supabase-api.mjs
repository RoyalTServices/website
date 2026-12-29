import {shipmentPricing,shipmentReportCost} from './accounting-math.js';
import {createHash,randomUUID,timingSafeEqual} from 'node:crypto';
import {supabaseClients} from './supabase-client.mjs';
import {failure,clean,uuid,reference,validDate,numeric,customer,requestPayload,publicTracking,vendorName,paymentDetails,paymentChargeEdit,paymentStatus,accountingPaymentDetails} from './business-validation.mjs';
import {courierAdapters} from './courier-adapters.mjs';
import {currentRates,rateStorage} from './rate-storage.mjs';
import {billingApi} from './billing-api.mjs';
import {notifyRequest} from './request-notification.mjs';
import {shipmentPaymentRow} from './payment-math.js';

const shipments='royalt_shipments',enquiries='royalt_enquiries',customers='royalt_customers';
const send=(res,status,data)=>{res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store','X-Robots-Tag':'noindex, nofollow'});res.end(JSON.stringify(data));};
export async function result(query) {const {data,error}=await query;if(error)throw failure(error.code==='23505'?'This record already exists. Refresh before retrying.':'The operation could not be completed. Please try again.',error.code==='23505'?409:503);return data;}
export async function jsonBody(req,maxBytes=32000) {
  let value='',parsed;try {
    if(req.body!==undefined){parsed=typeof req.body==='string'?JSON.parse(req.body):req.body;value=JSON.stringify(parsed);}
    else{for await(const chunk of req){value+=chunk;if(Buffer.byteLength(value)>maxBytes)throw failure('The request is too large.',413);}parsed=JSON.parse(value);}
  }catch(error){if(error.status)throw error;throw failure('Enter valid request details.');}
  if(Buffer.byteLength(value)>maxBytes)throw failure('The request is too large.',413);
  if(!parsed||typeof parsed!=='object'||Array.isArray(parsed))throw failure('Enter valid request details.');return parsed;
}
const legacyRecord=s=>({id:s.id,reference:s.reference,type:s.request_type,status:s.booking_status,name:s.royalt_customers?.name||'',email:s.royalt_customers?.email||'',phone:s.royalt_customers?.phone||'',company:s.royalt_customers?.company||'',customerId:s.customer_id,service:s.service,address:s.sender?.address||'',sender:s.sender,receiver:s.receiver,origin:s.origin,destination:s.destination,fromPin:s.from_pin,toPin:s.to_pin,kind:s.shipment_kind,weight:s.weight||'',boxes:s.packages||'',dimensions:s.dimensions,declaredValue:s.declared_value,perKg:s.per_kg,totalValue:s.total_value,receiptStatus:s.receipt_status||'pending',receiptReference:s.receipt_reference||'',receiptDocumentId:s.receipt_document_id||null,message:s.package_description,pickupDate:s.pickup_date||'',carrier:s.courier_partner||'',trackingId:s.external_tracking_number,trackingStatus:s.tracking_status,shippingCost:s.shipping_cost,sellingPrice:s.selling_price,currency:s.currency,estimatedDelivery:s.estimated_delivery||'',deliveredAt:s.delivered_at||'',lastSync:s.last_tracking_sync||'',staffNotes:s.staff_notes,createdAt:s.created_at,updatedAt:s.updated_at,history:[...(s.legacy_data?.history||[]),...(s.royalt_activity||[]).map(e=>({at:e.created_at,text:e.message,by:'Staff'}))]});

export function supabaseApi({env=process.env,clients=supabaseClients,adapters=courierAdapters(env)}={}) {
  const digest=value=>createHash('sha256').update(value).digest();
  const hash=value=>digest(value).toString('hex');
  const ip=req=>env.VERCEL?String(req.headers['x-vercel-forwarded-for']||req.socket.remoteAddress).split(',')[0].trim():req.socket.remoteAddress;
  async function limit(service,req,scope,n=30,seconds=3600) {
    const salt=env.RATE_LIMIT_SECRET||env.CRON_SECRET||env.SUPABASE_SECRET_KEY||'';
    if(!await result(service.rpc('royalt_rate_limit',{p_key:hash(salt+scope+ip(req)),p_limit:n,p_window:seconds})))throw failure('Too many requests. Please try again later.',429);
  }
  async function authorized(staff) {
    const {data,error}=await staff.auth.getUser();if(error||!data.user)throw failure('Please sign in to continue.',401);
    if(!await result(staff.rpc('royalt_staff_access')))throw failure('This staff session is no longer authorized.',403);
    const profile=await result(staff.from('royalt_staff_profiles').select('id,email,display_name,role,active').eq('id',data.user.id).maybeSingle());
    if(!profile?.active)throw failure('Staff access is not enabled for this account.',403);return profile;
  }
  async function record(staff,id) {const s=await result(staff.from(shipments).select('*,royalt_customers(*),royalt_activity(*)').eq('id',id).maybeSingle());if(!s)throw failure('Shipment not found.',404);return legacyRecord(s);}
  async function activeVendor(staff,id){
    const vendor=await result(staff.from('royalt_vendors').select('id').eq('id',id).is('deleted_at',null).maybeSingle());
    if(!vendor)throw failure('Select an existing vendor.');
  }
  async function clearShipmentFiles(service,id){
    try{
      let query=service.from('royalt_file_cleanup').select('object_path');
      if(id)query=query.like('object_path',id+'/%');
      const files=await result(query.order('queued_at').limit(100));
      if(!files.length)return true;
      const paths=files.map(file=>file.object_path);
      await result(service.storage.from('royalt-documents').remove(paths));
      await result(service.from('royalt_file_cleanup').delete().in('object_path',paths));
      return paths.length<100;
    }catch{
      console.warn('Shipment document cleanup pending');
      return false;
    }
  }
  async function sync(service) {
    if(!await result(service.rpc('royalt_claim_sync')))return {busy:true};
    const started=Date.now(),run=await result(service.from('royalt_sync_runs').insert({}).select('id').single());let processed=0,failed=0;const errors=[];
    try {
      await clearShipmentFiles(service);
      const partners=await result(service.from('royalt_courier_partners').select('code,integration_status'));
      const enabled=Object.entries(adapters).filter(([code,adapter])=>adapter.configured&&partners.some(p=>p.code===code&&p.integration_status!=='disabled')).map(([code])=>code);
      const active=enabled.length?await result(service.from(shipments).select('id,courier_partner,external_tracking_number,sync_failures').in('courier_partner',enabled).not('external_tracking_number','eq','').not('tracking_status','in','(delivered,cancelled)').neq('booking_status','cancelled').lte('next_tracking_sync',new Date().toISOString()).order('next_tracking_sync').limit(8)):[];
      let lastDhl=0;
      for(const s of active) {
        if(Date.now()-started>45000)break;
        const adapter=adapters[s.courier_partner];
        try {
          if(s.courier_partner==='DHL'&&lastDhl){const wait=5100-(Date.now()-lastDhl);if(wait>0)await new Promise(resolve=>setTimeout(resolve,wait));}
          if(s.courier_partner==='DHL')lastDhl=Date.now();
          const update=await adapter.track(s.external_tracking_number);
          await result(service.rpc('royalt_apply_tracking',{p_id:s.id,p_status:update.status,p_estimated:update.estimated,p_delivered:update.delivered,p_events:update.events}));processed++;
          const partner=partners.find(p=>p.code===s.courier_partner);if(partner.integration_status==='unconfigured'){await result(service.from('royalt_courier_partners').update({integration_status:'configured'}).eq('code',partner.code).neq('integration_status','disabled'));partner.integration_status='configured';}
        } catch(error) {
          failed++;errors.push({shipmentId:s.id,partner:s.courier_partner,status:Number(error.status)||0});
          await result(service.from(shipments).update({sync_failures:s.sync_failures+1,next_tracking_sync:new Date(Date.now()+Math.min(24,2**Math.min(s.sync_failures,5))*3600000).toISOString()}).eq('id',s.id));
        }
      }
      await result(service.from('royalt_sync_runs').update({finished_at:new Date().toISOString(),processed,failed,errors}).eq('id',run.id));
      return {processed,failed};
    } finally {await result(service.rpc('royalt_release_sync'));}
  }
  return async(req,res,pathname)=>{
    if(!pathname.startsWith('/api/'))return false;
    try {
      if(!['GET','POST','PATCH'].includes(req.method))throw failure('Method not allowed.',405);
      const url=new URL(req.url,'http://localhost');
      if(req.method!=='GET'&&pathname!=='/api/cron/tracking') {
        if(req.headers.origin&&![`https://${req.headers.host}`,`http://${req.headers.host}`].includes(req.headers.origin))throw failure('Request origin not allowed.',403);
        if(!pathname.endsWith('/documents')&&!req.headers['content-type']?.startsWith('application/json'))throw failure('Use JSON for this request.',415);
      }
      // Check cron secret before creating any database client.
      if(pathname==='/api/cron/tracking') {
        if(req.method!=='POST')throw failure('Method not allowed.',405);
        const secret=env.CRON_SECRET||'';
        if(secret.length<32||!timingSafeEqual(digest(req.headers.authorization||''),digest('Bearer '+secret)))throw failure('Unauthorized.',401);
        const {service}=clients(req,res,env);send(res,200,await sync(service));return true;
      }
      if(pathname.startsWith('/api/internal/')&&!['/api/internal/login','/api/internal/accept-invite','/api/internal/session','/api/internal/setup','/api/internal/logout'].includes(pathname)&&!req.headers.cookie?.includes('sb-'))throw failure('Please sign in to continue.',401);
      // Reject invalid intake before accessing the database.
      const submitted=pathname==='/api/requests'&&req.method==='POST'?requestPayload(await jsonBody(req)):null;
      const {staff,service}=clients(req,res,env);
      if(pathname==='/api/rates'&&req.method==='GET') {send(res,200,await currentRates(service));return true;}
      if(pathname==='/api/requests'&&req.method==='POST') {
        await limit(service,req,'request',15);const values=submitted;
        const ref=await result(service.rpc('royalt_submit_request',{p_customer:values.customer,p_payload:values.payload,p_reference:reference(),p_key:values.key}));
        const notification=await notifyRequest(ref,values,{env});
        if(notification.status!=='sent')console.error('Request email notification pending:',ref,notification.status);
        send(res,201,{reference:ref,notification:notification.status});return true;
      }
      if(pathname==='/api/tracking'&&req.method==='GET') {
        await limit(service,req,'tracking',30);const ref=clean(url.searchParams.get('id'),50).toUpperCase();
        if(!/^RT-\d{8}-[A-F0-9]{16}$/.test(ref))throw failure('Shipment not found.',404);
        const s=await result(service.from(shipments).select('id,reference,tracking_status,courier_partner,estimated_delivery,last_tracking_sync').eq('reference',ref).maybeSingle());
        if(!s)throw failure('Shipment not found.',404);
        const events=await result(service.from('royalt_tracking_events').select('status,description,location,event_at,local_timestamp').eq('shipment_id',s.id).order('event_at',{ascending:false,nullsFirst:false}).order('created_at',{ascending:false}).limit(100));
        send(res,200,publicTracking(s,events));return true;
      }
      if(pathname==='/api/internal/login'&&req.method==='POST') {
        await limit(service,req,'login',8,900);const values=await jsonBody(req);
        const {error}=await staff.auth.signInWithPassword({email:clean(values.email||values.username,150).toLowerCase(),password:String(values.password||'').slice(0,200)});
        if(error)throw failure('Email or password is incorrect.',401);
        try {const profile=await authorized(staff);send(res,200,{user:{...profile,username:profile.email}});}catch(error){await staff.auth.signOut({scope:'local'});throw error;}return true;
      }
      if(pathname==='/api/internal/accept-invite'&&req.method==='POST') {
        await limit(service,req,'invite',8,900);const values=await jsonBody(req);
        if(String(values.password||'').length<12||String(values.password).length>200)throw failure('Use a password of 12–200 characters.');
        const {error}=await staff.auth.verifyOtp({token_hash:clean(values.tokenHash,200),type:'invite'});if(error)throw failure('The invite is invalid or expired. Ask your administrator for a new invite.',401);
        const profile=await authorized(staff),updated=await staff.auth.updateUser({password:values.password});if(updated.error)throw failure('The password could not be set. Please try again.');
        send(res,200,{user:{...profile,username:profile.email}});return true;
      }
      if(pathname==='/api/internal/session'&&req.method==='GET') {
        try {const profile=await authorized(staff);send(res,200,{setupRequired:false,user:{...profile,username:profile.email}});}catch(error){if([401,403].includes(error.status))send(res,200,{setupRequired:false,user:null});else throw error;}return true;
      }
      if(pathname==='/api/internal/setup')throw failure('Staff registration is disabled. Ask an administrator for an invitation.',403);
      if(pathname==='/api/internal/logout'&&req.method==='POST'){const {error}=await staff.auth.signOut({scope:'local'});if(error)throw failure('Sign out could not be completed. Please try again.');send(res,200,{ok:true});return true;}
      const profile=await authorized(staff);
      if(['/api/internal/receipts','/api/internal/shipment-options'].includes(pathname)&&req.method==='GET'){
        const page=Math.max(0,Math.min(10000,Number(url.searchParams.get('page'))||0));
        const {data,count,error}=await staff.from(shipments).select('*,royalt_customers(name)',{count:'exact'}).order('created_at',{ascending:false}).order('id').range(page*50,page*50+49);
        if(error)throw failure('Shipments could not be read.',503);
        send(res,200,{records:data.map(legacyRecord),total:count});return true;
      }
      const receipt=pathname.match(/^\/api\/internal\/records\/([a-f0-9-]+)\/receipt$/i);
      if(receipt&&uuid(receipt[1])){
        if(req.method!=='PATCH')throw failure('Method not allowed.',405);
        const v=await jsonBody(req);if(!['received','pending'].includes(v.receiptStatus))throw failure('Choose Received or Pending.');
        if(!v.updatedAt)throw failure('Refresh the shipment before saving.');
        const reference=clean(v.receiptReference,150);if(v.receiptStatus==='received'&&!reference)throw failure('Enter the receipt reference number.');
        if(v.receiptDocumentId){if(!uuid(v.receiptDocumentId))throw failure('Choose a valid receipt file.');const document=await result(staff.from('royalt_documents').select('id').eq('id',v.receiptDocumentId).eq('shipment_id',receipt[1]).eq('kind','receipt').maybeSingle());if(!document)throw failure('Receipt file not found.');}
        const changed=await result(staff.from(shipments).update({receipt_status:v.receiptStatus,...(v.receiptStatus==='received'?{receipt_reference:reference,receipt_document_id:v.receiptDocumentId||null}:{}),updated_at:new Date().toISOString()}).eq('id',receipt[1]).eq('updated_at',v.updatedAt).select('id').maybeSingle());
        if(!changed)throw failure('This shipment changed. Refresh before saving.',409);
        send(res,200,{ok:true});return true;
      }
      if(pathname==='/api/internal/profit-loss'&&req.method==='GET'){
        const from=url.searchParams.get('from')||'',to=url.searchParams.get('to')||'',q=(url.searchParams.get('q')||'').trim().slice(0,200),sort=url.searchParams.get('sort')||'date_desc';
        if(from&&!validDate(from)||to&&!validDate(to)||from&&to&&from>to)throw failure('Choose a valid date range.');
        const page=Math.max(0,Math.min(10000,Number(url.searchParams.get('page'))||0));
        send(res,200,await result(staff.rpc('royalt_profit_loss',{p_from:from||null,p_to:to||null,p_page:page,p_search:q,p_sort:sort})));return true;
      }
      if(pathname==='/api/internal/vendors') {
        if(req.method==='GET') {
          send(res,200,{vendors:await result(staff.from('royalt_vendors').select('id,name,created_at').is('deleted_at',null).order('name'))});return true;
        }
        if(req.method==='POST') {
          const values=await jsonBody(req),name=vendorName(values.name);
          const vendor=await result(staff.from('royalt_vendors').insert({name,created_by:profile.id}).select('id,name,created_at').single());
          send(res,201,{vendor});return true;
        }
        throw failure('Method not allowed.',405);
      }
      const removeVendor=pathname.match(/^\/api\/internal\/vendors\/([a-f0-9-]+)$/i);
      if(removeVendor&&uuid(removeVendor[1])){
        if(req.method!=='PATCH')throw failure('Method not allowed.',405);
        if((await jsonBody(req)).action!=='delete')throw failure('Choose a valid vendor action.');
        const vendor=await result(staff.from('royalt_vendors').update({deleted_at:new Date().toISOString()}).eq('id',removeVendor[1]).select('id,name').maybeSingle());
        if(!vendor)throw failure('Vendor not found.',404);
        send(res,200,{ok:true});return true;
      }
      if(pathname==='/api/internal/payments') {
        if(req.method!=='GET')throw failure('Method not allowed.',405);
        const page=Math.max(0,Math.min(10000,Number(url.searchParams.get('page'))||0));
        let query=staff.from(shipments).select('*,royalt_customers(name),royalt_payments(*,royalt_vendors(name))',{count:'exact'}).order('created_at',{ascending:false}).order('id');
        const {data,count,error}=await query.range(page*50,page*50+49);
        if(error)throw failure('Payments could not be read. Please try again.',503);
        send(res,200,{payments:data.map(shipment=>shipmentPaymentRow(shipment,shipment.royalt_payments)),total:count});return true;
      }
      if(pathname==='/api/internal/business-settings'||pathname.startsWith('/api/internal/invoices')||/^\/api\/internal\/records\/[a-f0-9-]+\/invoice$/i.test(pathname)){
        const data=await billingApi(service,profile,req,pathname,url,jsonBody);if(data===null)throw failure('Billing endpoint not found.',404);send(res,200,data);return true;
      }
      if(pathname==='/api/internal/rates'&&['GET','POST'].includes(req.method)) {
        if(req.method==='POST')await limit(service,req,'rate-upload',30);
        send(res,200,await rateStorage(service,profile,req.method,req.method==='POST'?await jsonBody(req,2050000):{}));return true;
      }
      if(pathname==='/api/internal/invite'&&req.method==='POST') {
        if(profile.role!=='admin')throw failure('Administrator access required.',403);
        const values=await jsonBody(req),email=customer({name:'Staff',email:values.email}).email,role=values.role==='admin'?'admin':'staff';
        const origin=env.APP_URL||env.SITE_URL;if(!origin?.startsWith('https://'))throw failure('Configure APP_URL before inviting staff.',503);
        const {data,error}=await service.auth.admin.generateLink({type:'invite',email,options:{redirectTo:origin+'/internal'}});if(error)throw failure('The invitation could not be created. Check whether this account already exists.',503);
        await result(service.from('royalt_staff_profiles').upsert({id:data.user.id,email,display_name:clean(values.name,100),role,active:true}));send(res,201,{ok:true,inviteUrl:origin+'/internal?token_hash='+encodeURIComponent(data.properties.hashed_token)+'&type=invite'});return true;
      }
      if(pathname==='/api/internal/tracking-settings'&&req.method==='GET') {
        if(profile.role!=='admin')throw failure('Administrator access required.',403);
        send(res,200,{url:(env.APP_URL||env.SITE_URL)+'/api/cron/tracking',authorization:env.CRON_SECRET?'Bearer '+env.CRON_SECRET:'',configured:Boolean(env.CRON_SECRET)});return true;
      }
      if(pathname==='/api/internal/summary'&&req.method==='GET') {
        const counts={};for(const [key,column,value] of [['shipments',null,null],['pending','booking_status','new'],['inTransit','tracking_status','in_transit'],['delivered','tracking_status','delivered'],['exceptions','tracking_status','exception']]){let query=staff.from(shipments).select('id',{count:'exact',head:true});if(key==='pending')query=query.in('booking_status',['new','pending_pickup']);else if(column)query=query.eq(column,value);const {count,error}=await query;if(error)throw failure('Dashboard totals could not be read.',503);counts[key]=count;}
        const recent=await result(staff.from(enquiries).select('*,royalt_customers(name,email,phone)').order('created_at',{ascending:false}).limit(5));send(res,200,{counts,recent});return true;
      }
      if(pathname==='/api/internal/records'&&req.method==='GET') {
        const page=Math.max(0,Math.min(10000,Number(url.searchParams.get('page'))||0)),q=clean(url.searchParams.get('q'),80).replace(/[^a-zA-Z0-9 @._-]/g,'');
        let query=staff.from(shipments).select('*,royalt_customers(*),royalt_activity(*),royalt_payments(amount,manual_margin,margin)',{count:'exact'}).order('created_at',{ascending:false});
        if(url.searchParams.get('status'))query=query.eq('booking_status',url.searchParams.get('status'));
        if(url.searchParams.get('trackingStatus'))query=query.eq('tracking_status',url.searchParams.get('trackingStatus'));
        if(q){const people=await result(staff.from(customers).select('id').or(`name.ilike.%${q}%,email.ilike.%${q}%,phone.ilike.%${q}%`).limit(100));query=query.or(`reference.ilike.%${q}%,external_tracking_number.ilike.%${q}%,destination.ilike.%${q}%${people.length?',customer_id.in.('+people.map(p=>p.id).join(',')+')':''}`);}
        const {data,count,error}=await query.range(page*50,page*50+49);if(error)throw failure('Shipments could not be read.',503);send(res,200,{records:data.map(s=>({...legacyRecord(s),reportCost:shipmentReportCost(s.royalt_payments||[])})),total:count,page});return true;
      }
      if(pathname==='/api/internal/records'&&req.method==='POST') {
        const values=requestPayload(await jsonBody(req),true);
        // The service-only transaction creates a request, not a carrier booking.
        const ref=await result(service.rpc('royalt_submit_request',{p_customer:values.customer,p_payload:values.payload,p_reference:reference(),p_key:values.key}));
        const s=await result(staff.from(shipments).select('id').eq('reference',ref).single());send(res,201,{record:await record(staff,s.id)});return true;
      }
      const paymentEdit=pathname.match(/^\/api\/internal\/records\/([a-f0-9-]+)\/payments\/([a-f0-9-]+)$/i);
      if(paymentEdit&&uuid(paymentEdit[1])&&uuid(paymentEdit[2])){
        if(req.method!=='PATCH')throw failure('Method not allowed.',405);
        const shipment=await record(staff,paymentEdit[1]);
        const current=await result(staff.from('royalt_payments').select('*').eq('id',paymentEdit[2]).eq('shipment_id',shipment.id).maybeSingle());
        if(!current)throw failure('Payment not found.',404);
        const v=await jsonBody(req);if(v.updatedAt!==current.updated_at)throw failure('This payment changed. Reopen it before saving.',409);
        const patch=v.accountingMode===true?accountingPaymentDetails(v,shipment):paymentChargeEdit(v,current,shipment);
        if(!patch.accounting_mode&&patch.vendor_id!==current.vendor_id)await activeVendor(staff,patch.vendor_id);
        const payment=await result(staff.from('royalt_payments').update({...patch,updated_at:new Date().toISOString()}).eq('id',current.id).eq('shipment_id',shipment.id).eq('updated_at',current.updated_at).select('*').maybeSingle());
        if(!payment)throw failure('This payment changed. Reopen it before saving.',409);
        send(res,200,{payment});return true;
      }
      const deletion=pathname.match(/^\/api\/internal\/records\/([a-f0-9-]+)\/delete$/i);
      if(deletion&&uuid(deletion[1])&&req.method==='POST'){
        if(profile.role!=='admin')throw failure('Administrator access required.',403);
        const {reference,updatedAt}=await jsonBody(req);
        if(!reference||!updatedAt||!Number.isFinite(Date.parse(updatedAt)))throw failure('Reopen the shipment before deleting.');
        const outcome=await result(staff.rpc('royalt_delete_shipment',{p_id:deletion[1],p_reference:reference,p_updated:updatedAt}));
        if(outcome==='invoiced')throw failure('This shipment has an issued GST invoice and cannot be deleted.',409);
        if(outcome==='invalid_path')throw failure('Check the linked documents before deleting this shipment.',409);
        if(outcome!=='deleted')throw failure('Shipment changed or no longer exists. Reopen it and try again.',409);
        const pending=!await clearShipmentFiles(service,deletion[1]);
        send(res,200,{ok:true,cleanupPending:pending});return true;
      }
      const match=pathname.match(/^\/api\/internal\/records\/([a-f0-9-]+)(?:\/(events|payments|documents))?$/i);
      if(match&&uuid(match[1])) {
        const id=match[1],section=match[2],shipment=await record(staff,id);
        if(!section&&req.method==='GET'){send(res,200,{record:await record(staff,id)});return true;}
        if(!section&&req.method==='PATCH') {
          const v=await jsonBody(req);if(!['new','confirmed','pending_pickup','in_progress','completed','cancelled'].includes(v.status))throw failure('Choose a valid shipment status.');
          if(v.pickupDate&&!validDate(v.pickupDate)||v.estimatedDelivery&&!validDate(v.estimatedDelivery))throw failure('Enter valid dates.');
          if(v.carrier&&!['DHL','UPS','SELF'].includes(v.carrier))throw failure('Choose DHL, UPS or Self.');
          const update={booking_status:v.status,pickup_date:v.pickupDate||null,courier_partner:v.carrier||null,external_tracking_number:clean(v.trackingId,80),staff_notes:clean(v.staffNotes),updated_at:new Date().toISOString()};
          if(!v.updatedAt||!Number.isFinite(Date.parse(v.updatedAt)))throw failure('Refresh the shipment before saving.');
          if(v.service!==undefined)update.service=clean(v.service,100);
          if(v.message!==undefined)update.package_description=clean(v.message);
          if(v.boxes!==undefined)update.packages=numeric(v.boxes,'package count',{integer:true,min:1,max:9999});
          for(const [input,column] of [['shippingCost','shipping_cost'],['sellingPrice','selling_price'],['declaredValue','declared_value'],['weight','weight']])if(v[input]!==undefined)update[column]=numeric(v[input],input,{min:input==='weight'?.001:0})??(['shippingCost','sellingPrice'].includes(input)?0:null);
          if(v.estimatedDelivery!==undefined)update.estimated_delivery=v.estimatedDelivery||null;
          if(v.trackingStatus!==undefined){if(!['pending','in_transit','delivered','exception','cancelled','unknown'].includes(v.trackingStatus))throw failure('Choose a valid tracking status.');update.tracking_status=v.trackingStatus;}
          if(v.sender!==undefined)update.sender={name:clean(v.sender?.name,100),address:clean(v.sender?.address,500),phone:clean(v.sender?.phone,30)};
          if(v.receiver!==undefined)update.receiver={name:clean(v.receiver?.name,100),address:clean(v.receiver?.address,500),phone:clean(v.receiver?.phone,30)};
          if(v.dimensions!==undefined){update.dimensions={};for(const field of ['length','width','height'])update.dimensions[field]=numeric(v.dimensions[field],field,{min:.001,max:9999});}
          if(v.origin!==undefined)update.origin=clean(v.origin,120);if(v.destination!==undefined)update.destination=clean(v.destination,120);
          if(v.status==='cancelled')update.tracking_status='cancelled';if(v.trackingStatus==='delivered'||v.status==='completed'){update.tracking_status='delivered';update.delivered_at=new Date().toISOString();}
          if(v.trackingId||v.carrier)update.next_tracking_sync=new Date().toISOString();
          if(v.perKg!==undefined)update.per_kg=shipmentPricing({...shipment,...v}).perKg;
          else if(v.weight!==undefined&&shipment.perKg!=null)shipmentPricing({...shipment,weight:v.weight});
          const changed=await result(staff.rpc('royalt_update_shipment',{p_id:id,p_expected:v.updatedAt||null,p_patch:update}));if(!changed)throw failure('This shipment changed. Refresh before saving.',409);
          send(res,200,{record:await record(staff,id)});return true;
        }
        if(section==='events') {
          if(req.method==='GET'){send(res,200,{events:await result(staff.from('royalt_tracking_events').select('*').eq('shipment_id',id).order('event_at',{ascending:false}).limit(100))});return true;}
          if(req.method==='POST'){const v=await jsonBody(req);if(!validDate(clean(v.timestamp,30).slice(0,10))||!Number.isFinite(Date.parse(v.timestamp)))throw failure('Enter a valid event timestamp.');if(!['pending','in_transit','delivered','exception','cancelled','unknown'].includes(v.status))throw failure('Choose a tracking status.');await result(staff.from('royalt_tracking_events').upsert({shipment_id:id,event_key:uuid(v.requestKey)?v.requestKey:randomUUID(),status:v.status,description:clean(v.description,500),location:clean(v.location,150),event_at:new Date(v.timestamp).toISOString()},{onConflict:'shipment_id,event_key',ignoreDuplicates:true}));await result(staff.from(shipments).update({tracking_status:v.status,last_tracking_sync:new Date().toISOString(),...(v.status==='delivered'?{booking_status:'completed',delivered_at:new Date(v.timestamp).toISOString()}:v.status==='cancelled'?{booking_status:'cancelled'}:{})}).eq('id',id));send(res,201,{ok:true});return true;}
        }
        if(section==='payments') {
          if(req.method==='GET'){send(res,200,{payments:await result(staff.from('royalt_payments').select('*,royalt_vendors(name)').eq('shipment_id',id).order('paid_at',{ascending:false}))});return true;}
          if(req.method==='POST'){const v=await jsonBody(req),details=v.accountingMode===true?accountingPaymentDetails(v,shipment):paymentDetails(v);if(!details.amount||!clean(v.method,50))throw failure('Enter the amount and payment method.');if(details.vendor_id)await activeVendor(staff,details.vendor_id);await result(staff.from('royalt_payments').insert({shipment_id:id,...details,currency:'INR',method:clean(v.method,50),transaction_reference:clean(v.transactionReference,150),status:paymentStatus(v.status??'paid'),created_by:profile.id,idempotency_key:uuid(v.requestKey)?v.requestKey:randomUUID()}));send(res,201,{ok:true});return true;}
        }
        if(section==='documents') {
          if(req.method==='GET'){const docs=await result(staff.from('royalt_documents').select('*').eq('shipment_id',id).order('created_at',{ascending:false}));const documents=[];for(const d of docs){const signed=await result(staff.storage.from('royalt-documents').createSignedUrl(d.object_path,60,{download:d.file_name}));documents.push({...d,url:signed.signedUrl});}send(res,200,{documents});return true;}
          if(req.method==='POST') {
            let bytes;if(req.body!==undefined){if(!Buffer.isBuffer(req.body))throw failure('Upload a PDF file.');bytes=req.body;}else {const chunks=[];let size=0;for await(const chunk of req){size+=chunk.length;if(size>2097152)throw failure('PDF files must be 2 MB or smaller.',413);chunks.push(chunk);}bytes=Buffer.concat(chunks);}
            const contentType=req.headers['content-type'],kind=url.searchParams.get('kind');
            const pdf=contentType==='application/pdf'&&bytes.subarray(0,5).toString()==='%PDF-';
            const png=contentType==='image/png'&&bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]));
            const jpg=contentType==='image/jpeg'&&bytes[0]===255&&bytes[1]===216&&bytes[2]===255;
            if(!bytes.length||bytes.length>2097152||!(pdf||(kind==='receipt'&&(png||jpg))))throw failure('Upload a valid PDF, JPG or PNG up to 2 MB.');
            if(!['label','invoice','pickup','pod','other','receipt'].includes(kind))throw failure('Choose a document type.');
            const fileName=clean(url.searchParams.get('name'),150).replace(/[\/\\\u0000-\u001f]/g,'_')||'document.pdf',objectPath=id+'/'+randomUUID()+(png?'.png':jpg?'.jpg':'.pdf');
            await result(service.storage.from('royalt-documents').upload(objectPath,bytes,{contentType,upsert:false}));
            let document;try{document=await result(staff.from('royalt_documents').insert({shipment_id:id,object_path:objectPath,file_name:fileName,content_type:contentType,size_bytes:bytes.length,kind,uploaded_by:profile.id}).select('id').single());}catch(error){await service.storage.from('royalt-documents').remove([objectPath]);throw error;}send(res,201,{ok:true,documentId:document.id});return true;
          }
        }
      }
      if(pathname==='/api/internal/enquiries'&&req.method==='GET'){const page=Math.max(0,Number(url.searchParams.get('page'))||0);let query=staff.from(enquiries).select('*,royalt_customers(*)',{count:'exact'}).order('created_at',{ascending:false});if(url.searchParams.get('status'))query=query.eq('status',url.searchParams.get('status'));const {data,count,error}=await query.range(page*50,page*50+49);if(error)throw failure('Enquiries could not be read.',503);send(res,200,{enquiries:data,total:count,page});return true;}
      const enquiry=pathname.match(/^\/api\/internal\/enquiries\/([a-f0-9-]+)$/i);
      const convert=pathname.match(/^\/api\/internal\/enquiries\/([a-f0-9-]+)\/booking$/i);
      if(convert&&uuid(convert[1])&&req.method==='POST'){const id=await result(staff.rpc('royalt_convert_enquiry',{p_id:convert[1]}));send(res,201,{record:await record(staff,id)});return true;}
      if(enquiry&&uuid(enquiry[1])&&req.method==='PATCH'){const v=await jsonBody(req);if(!['new','reviewing','resolved','closed'].includes(v.status))throw failure('Choose an enquiry status.');const data=await result(staff.from(enquiries).update({status:v.status,staff_notes:clean(v.staffNotes),updated_at:new Date().toISOString()}).eq('id',enquiry[1]).select('id'));if(!data.length)throw failure('Enquiry not found.',404);send(res,200,{ok:true});return true;}
      if(pathname==='/api/internal/customers'&&req.method==='GET'){const page=Math.max(0,Number(url.searchParams.get('page'))||0);let query=staff.from(customers).select('*',{count:'exact'}).order('created_at',{ascending:false});const q=clean(url.searchParams.get('q'),80).replace(/[^a-zA-Z0-9 @._-]/g,'');if(q)query=query.or(`name.ilike.%${q}%,email.ilike.%${q}%,phone.ilike.%${q}%`);const {data,count,error}=await query.range(page*50,page*50+49);if(error)throw failure('Customers could not be read.',503);send(res,200,{customers:data,total:count,page});return true;}
      const person=pathname.match(/^\/api\/internal\/customers\/([a-f0-9-]+)$/i);
      if(person&&uuid(person[1])){if(req.method==='PATCH'){const c=customer(await jsonBody(req));const rows=await result(staff.from(customers).update({name:c.name,email:c.email,phone:c.phone,company:c.company,gstin:c.gstin,billing_address:c.billingAddress,updated_at:new Date().toISOString()}).eq('id',person[1]).select('id'));if(!rows.length)throw failure('Customer not found.',404);send(res,200,{ok:true});return true;}if(req.method==='GET'){send(res,200,{shipments:(await result(staff.from(shipments).select('*,royalt_customers(*),royalt_activity(*)').eq('customer_id',person[1]).order('created_at',{ascending:false}).limit(100))).map(legacyRecord)});return true;}}
      throw failure('Not found.',404);
    }catch(error){send(res,error.status||503,{error:error.status?error.message:'The service is temporarily unavailable. Your changes have not been confirmed.'});return true;}
  };
}
