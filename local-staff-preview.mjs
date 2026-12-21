import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {requestStore} from './request-store.mjs';
import {failure,vendorName,numeric,requestPayload,reference,uuid,paymentDetails,paymentChargeEdit} from './business-validation.mjs';
import {shipmentPaymentRow} from './payment-math.js';

// Explicit, loopback-only preview. This never connects to hosted staff data.
export function localStaffPreview(root,{storage=requestStore(root,{databaseUrl:'',vercel:false,storePath:path.join(root,'preview','staff-store.json')})}={}) {
  const user={id:'00000000-0000-4000-8000-000000000001',email:'preview@localhost',display_name:'Local preview',role:'staff'};
  const send=(res,status,data)=>{res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify(data));};
  const body=async req=>{
    let raw='';for await(const chunk of req){raw+=chunk;if(Buffer.byteLength(raw)>32000)throw failure('Request too large.',413);}
    try{const data=JSON.parse(raw);if(!data||typeof data!=='object'||Array.isArray(data))throw Error();return data;}catch{throw failure('Enter valid request details.');}
  };
  return async(req,res,pathname)=>{
    if(!pathname.startsWith('/api/internal/'))return false;
    try{
      if(!['127.0.0.1','::1','::ffff:127.0.0.1'].includes(req.socket.remoteAddress))throw failure('Local preview only.',403);
      if(!/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(req.headers.host||''))throw failure('Local preview only.',403);
      if(!['GET','POST','PATCH'].includes(req.method))throw failure('Method not allowed.',405);
      if(req.method!=='GET'){
        if(req.headers.origin&&req.headers.origin!==`http://${req.headers.host}`)throw failure('Request origin not allowed.',403);
        if(!req.headers['content-type']?.startsWith('application/json'))throw failure('Use JSON for this request.',415);
      }
      const url=new URL(req.url,'http://localhost');
      if(pathname==='/api/internal/session'){send(res,200,{user});return true;}
      if(pathname==='/api/internal/logout'){send(res,200,{ok:true});return true;}
      if(pathname==='/api/internal/login')throw failure('This is a local preview. Refresh to reopen it.');
      if(pathname==='/api/internal/vendors'){
        if(req.method==='GET'){const store=await storage.read();send(res,200,{vendors:(store.vendors||[]).filter(v=>!v.deleted_at).toSorted((a,b)=>a.name.localeCompare(b.name))});return true;}
        if(req.method!=='POST')throw failure('Method not allowed.',405);
        const name=vendorName((await body(req)).name);
        const vendor=await storage.mutate(store=>{
          store.vendors||=[];if(store.vendors.some(v=>!v.deleted_at&&v.name.toLowerCase()===name.toLowerCase()))throw failure('A vendor with this name already exists.',409);
          const vendor={id:randomUUID(),name,created_at:new Date().toISOString()};store.vendors.push(vendor);return vendor;
        });send(res,201,{vendor});return true;
      }
      const removeVendor=pathname.match(/^\/api\/internal\/vendors\/([a-f0-9-]+)$/i);
      if(removeVendor){
        if(req.method!=='PATCH')throw failure('Method not allowed.',405);
        if((await body(req)).action!=='delete')throw failure('Choose a valid vendor action.');
        await storage.mutate(store=>{
          const vendor=(store.vendors||[]).find(v=>v.id===removeVendor[1]);if(!vendor)throw failure('Vendor not found.',404);
          vendor.deleted_at||=new Date().toISOString();
        });send(res,200,{ok:true});return true;
      }
      if(pathname==='/api/internal/summary'&&req.method==='GET'){
        const {records}=await storage.read();send(res,200,{counts:{shipments:records.length,pending:records.filter(r=>['new','pending_pickup'].includes(r.status)).length,inTransit:records.filter(r=>r.trackingStatus==='in_transit').length,delivered:records.filter(r=>r.trackingStatus==='delivered').length,exceptions:records.filter(r=>r.trackingStatus==='exception').length},recent:[]});return true;
      }
      if(pathname==='/api/internal/records'){
        if(req.method==='GET'){
          let {records}=await storage.read();const q=(url.searchParams.get('q')||'').toLowerCase();
          records=records.filter(r=>[r.name,r.reference,r.trackingId,r.destination].join(' ').toLowerCase().includes(q));
          for(const [param,key] of [['status','status'],['trackingStatus','trackingStatus']])if(url.searchParams.get(param))records=records.filter(r=>r[key]===url.searchParams.get(param));
          const page=Math.max(0,Number(url.searchParams.get('page'))||0);send(res,200,{records:records.slice(page*50,page*50+50),total:records.length});return true;
        }
        if(req.method!=='POST')throw failure('Method not allowed.',405);
        const v=await body(req),validated=requestPayload(v,true),now=new Date().toISOString();
        const record={...validated.payload,...validated.customer,id:randomUUID(),reference:reference(),status:'new',trackingStatus:'pending',shippingCost:0,sellingPrice:0,createdAt:now,updatedAt:now,history:[]};
        await storage.mutate(store=>store.records.push(record));send(res,201,{record});return true;
      }
      if(pathname==='/api/internal/payments'&&req.method==='GET'){
        const store=await storage.read(),records=store.records.toSorted((a,b)=>String(b.createdAt||'').localeCompare(String(a.createdAt||''))||b.id.localeCompare(a.id));
        const total=records.length,page=Math.max(0,Number(url.searchParams.get('page'))||0);
        const payments=records.slice(page*50,page*50+50).map(record=>shipmentPaymentRow(record,(store.payments||[]).filter(p=>p.shipment_id===record.id).map(p=>({...p,royalt_vendors:{name:(store.vendors||[]).find(v=>v.id===p.vendor_id)?.name}}))));
        send(res,200,{payments,total});return true;
      }
      const edit=pathname.match(/^\/api\/internal\/records\/([a-f0-9-]+)\/payments\/([a-f0-9-]+)$/i);
      if(edit){
        if(req.method!=='PATCH')throw failure('Method not allowed.',405);
        const v=await body(req);
        const payment=await storage.mutate(store=>{
          const shipment=store.records.find(r=>r.id===edit[1]),current=(store.payments||[]).find(p=>p.id===edit[2]&&p.shipment_id===edit[1]);
          if(!shipment||!current)throw failure('Payment not found.',404);
          if(v.updatedAt!==(current.updated_at||current.created_at||current.paid_at))throw failure('This payment changed. Reopen it before saving.',409);
          const patch=paymentChargeEdit(v,current,shipment);
          if(patch.vendor_id!==current.vendor_id&&!(store.vendors||[]).some(vendor=>vendor.id===patch.vendor_id&&!vendor.deleted_at))throw failure('Select an existing vendor.');
          Object.assign(current,patch,{updated_at:new Date().toISOString()});return current;
        });send(res,200,{payment});return true;
      }
      const match=pathname.match(/^\/api\/internal\/records\/([a-f0-9-]+)(\/payments)?$/i);
      if(match){
        const record=(await storage.read()).records.find(r=>r.id===match[1]);if(!record)throw failure('Shipment not found.',404);
        if(match[2]){
          if(req.method==='GET'){const store=await storage.read();send(res,200,{payments:(store.payments||[]).filter(p=>p.shipment_id===record.id).map(p=>({...p,royalt_vendors:{name:(store.vendors||[]).find(v=>v.id===p.vendor_id)?.name}}))});return true;}
          if(req.method!=='POST')throw failure('Method not allowed.',405);
          const v=await body(req),details=paymentDetails(v),amount=details.amount;
          if(!amount||!v.method?.trim()||v.method.length>50||!['paid','pending','refunded'].includes(v.status)||!uuid(v.requestKey))throw failure('Enter a valid amount, payment method and status.');
          await storage.mutate(store=>{store.payments||=[];if(store.payments.some(p=>p.idempotency_key===v.requestKey))return;
            if(details.vendor_id&&!(store.vendors||[]).some(v=>v.id===details.vendor_id&&!v.deleted_at))throw failure('Select an existing vendor.');
            store.payments.push({id:randomUUID(),shipment_id:record.id,...details,currency:'INR',method:v.method.trim(),transaction_reference:String(v.transactionReference||'').slice(0,150),status:v.status,paid_at:new Date().toISOString(),idempotency_key:v.requestKey});});
          send(res,201,{ok:true});return true;
        }
        if(req.method==='GET'){send(res,200,{record});return true;}
        if(req.method==='PATCH'){
          const v=await body(req);const saved=await storage.mutate(store=>{
            const current=store.records.find(r=>r.id===record.id);if(v.updatedAt!==current.updatedAt)throw failure('This shipment changed. Refresh before saving.',409);
            for(const key of ['service','status','trackingStatus','carrier','trackingId','pickupDate','estimatedDelivery','message','staffNotes','sender','receiver','dimensions','origin','destination','boxes','weight','declaredValue'])if(v[key]!==undefined)current[key]=v[key];
            for(const key of ['shippingCost','sellingPrice'])if(v[key]!==undefined)current[key]=numeric(v[key],key)??0;
            current.updatedAt=new Date().toISOString();return current;
          });send(res,200,{record:saved});return true;
        }
      }
      if(pathname==='/api/internal/customers'&&req.method==='GET'){send(res,200,{customers:[],total:0});return true;}
      if(pathname==='/api/internal/enquiries'&&req.method==='GET'){send(res,200,{enquiries:[],total:0});return true;}
      throw failure('This feature requires a configured staff backend. The local preview supports shipments, vendors and customer payments.',503);
    }catch(error){send(res,error.status||500,{error:error.status?error.message:'The local preview could not save this request.'});return true;}
  };
}
