import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {localStaffPreview} from '../local-staff-preview.mjs';
import {vendorName,paymentDetails} from '../business-validation.mjs';
import {paymentTotal,shipmentPaymentRow} from '../payment-math.js';

test('shipment payment rows include unpaid shipments and summarize every receipt without changing data',()=>{
  const shipment={id:randomUUID(),reference:'RT-EXISTING',name:'Existing customer',status:'cancelled',service:'Express',origin:'India',destination:'UK',weight:2,sellingPrice:100,createdAt:'2026-12-22T00:00:00Z'};
  const unpaid=shipmentPaymentRow(shipment);assert.equal(unpaid.status,'not_recorded');assert.equal(unpaid.amount,null);assert.equal(unpaid.outstanding,100);assert.equal(unpaid.service,'Express');
  assert.equal(shipmentPaymentRow({...shipment,createdAt:'2026-12-21T20:00:00Z'}).booking_date,'2026-12-22');
  const receipts=[{id:'1',status:'paid',amount:60,paid_at:'2026-12-22T01:00:00Z'},{id:'2',status:'pending',amount:20,paid_at:'2026-12-22T02:00:00Z'},{id:'3',status:'refunded',amount:10,paid_at:'2026-12-22T03:00:00Z'}];
  const before=JSON.stringify({shipment,receipts}),row=shipmentPaymentRow(shipment,receipts);
  assert.equal(row.payment_count,3);assert.equal(row.net_paid,50);assert.equal(row.outstanding,50);assert.equal(row.status,'refunded');assert.equal(row.shipment_id,shipment.id);
  assert.equal(JSON.stringify({shipment,receipts}),before);
});

test('payment total adds fixed currency values exactly and rejects invalid charges',()=>{
  assert.equal(paymentTotal({subTotal:'100.10',extraCharges:'0.20',margin:'5.70'}).total,106);
  assert.equal(paymentTotal({subTotal:'1',extraCharges:'',margin:''}).total,1);
  for(const patch of [{subTotal:''},{subTotal:'1.001'},{extraCharges:-1},{margin:'abc'},{subTotal:'99999999',margin:1}])assert.throws(()=>paymentTotal({subTotal:'1',...patch}));
  const details={vendorId:randomUUID(),service:'Express',bookingDate:'2026-12-22',origin:'Hyderabad',destination:'London',weight:'2.5',subTotal:'100',extraCharges:'10',margin:'20',amount:'999'};
  assert.equal(paymentDetails(details).amount,130);
  for(const patch of [{vendorId:''},{bookingDate:'2026-02-30'},{weight:0},{origin:''},{destination:''},{service:''}])assert.throws(()=>paymentDetails({...details,...patch}));
});

test('vendor names normalize spaces and reject missing or oversized names',()=>{
  assert.equal(vendorName('  DHL   Express  '),'DHL Express');
  for(const value of ['', '   ', null, {}, 'a'.repeat(151)])assert.throws(()=>vendorName(value));
});

test('local staff preview rejects remote connections before reading or writing data',async()=>{
  const handler=localStaffPreview('.', {storage:{read(){throw Error('Must not read');},mutate(){throw Error('Must not write');}}});
  let status,data;
  await handler({method:'GET',url:'/api/internal/vendors',headers:{host:'localhost:4173'},socket:{remoteAddress:'192.0.2.1'}},{writeHead(code){status=code;},end(value){data=JSON.parse(value);}},'/api/internal/vendors');
  assert.equal(status,403);assert.equal(data.error,'Local preview only.');
});

test('local vendors persist and payments remain linked to customer shipments with retry deduplication',async()=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'royalt-ledger-'));
  let handler=localStaffPreview(root);
  const server=http.createServer((req,res)=>handler(req,res,new URL(req.url,'http://localhost').pathname));
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const origin=`http://127.0.0.1:${server.address().port}`;
  const request=async(route,body,extra={})=>{
    const res=await fetch(origin+'/api/internal/'+route,{method:body?'POST':'GET',headers:{'Content-Type':'application/json',...extra},body:body?JSON.stringify(body):undefined});
    return {status:res.status,data:await res.json()};
  };
  try{
    assert.equal((await request('vendors',{name:'   '})).status,400);
    const vendor=await request('vendors',{name:'DHL Express'});assert.equal(vendor.status,201);
    assert.equal((await request('vendors',{name:' dhl  express '})).status,409);
    handler=localStaffPreview(root);assert.equal((await request('vendors')).data.vendors[0].name,'DHL Express');
    const created=await request('records',{name:'Local customer',phone:'9000000000',message:'Local test parcel'});assert.equal(created.status,201);
    const immediate=(await request('payments')).data;assert.equal(immediate.total,1);assert.equal(immediate.payments[0].shipment_id,created.data.record.id);assert.equal(immediate.payments[0].status,'not_recorded');
    const id=created.data.record.id,key=randomUUID(),payment={vendorId:vendor.data.vendor.id,service:'International courier',bookingDate:'2026-12-22',origin:'Hyderabad',destination:'London',weight:'2.5',subTotal:'20',extraCharges:'3',margin:'2.50',amount:'999',method:'UPI',transactionReference:'LOCAL-TEST',status:'paid',requestKey:key};
    assert.equal((await request(`records/${id}/payments`,{...payment,subTotal:-1})).status,400);
    assert.equal((await request(`records/${id}/payments`,{...payment,vendorId:randomUUID()})).status,400);
    assert.equal((await request(`records/${id}/payments`,payment,{Origin:'https://foreign.test'})).status,403);
    assert.equal((await request(`records/${id}/payments`,payment)).status,201);
    assert.equal((await request(`records/${id}/payments`,payment)).status,201);
    handler=localStaffPreview(root);const list=(await request('payments')).data;
    assert.equal(list.total,1);assert.equal(list.payments[0].amount,25.5);assert.equal(list.payments[0].royalt_shipments.royalt_customers.name,'Local customer');
    assert.equal(list.payments[0].royalt_vendors.name,'DHL Express');assert.equal(list.payments[0].booking_date,'2026-12-22');assert.equal(list.payments[0].sub_total,20);assert.equal(list.payments[0].extra_charges,3);assert.equal(list.payments[0].margin,2.5);assert.equal(list.payments[0].weight,2.5);
    assert.equal((await request('payments?status=pending')).data.total,1);
    assert.equal((await request(`records/${randomUUID()}/payments`,payment)).status,404);
    const secondVendor=(await request('vendors',{name:'Updated vendor'})).data.vendor;
    const original=(await request(`records/${id}/payments`)).data.payments[0];
    const editPath=origin+`/api/internal/records/${id}/payments/${original.id}`;
    const editValues={vendorId:secondVendor.id,subTotal:'30',extraCharges:'4',margin:'6',status:'pending',comment:'Payment awaiting confirmation <script>',amount:999,updatedAt:original.paid_at};
    const patch=async(url,values)=>{const res=await fetch(url,{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify(values)});return {status:res.status,data:await res.json()};};
    assert.equal((await patch(editPath,{...editValues,subTotal:-1})).status,400);
    assert.equal((await patch(editPath,{...editValues,vendorId:randomUUID()})).status,400);
    assert.equal((await patch(editPath,{...editValues,status:'invalid'})).status,400);assert.equal((await patch(editPath,{...editValues,comment:'x'.repeat(3001)})).status,400);
    const saved=await patch(editPath,editValues);assert.equal(saved.status,200);assert.equal(saved.data.payment.amount,40);assert.equal(saved.data.payment.id,original.id);assert.equal(saved.data.payment.paid_at,original.paid_at);assert.equal(saved.data.payment.status,'pending');assert.equal(saved.data.payment.method,original.method);assert.equal(saved.data.payment.comment,editValues.comment);
    assert.equal((await patch(editPath,editValues)).status,409);
    assert.equal((await patch(origin+`/api/internal/records/${randomUUID()}/payments/${original.id}`,editValues)).status,404);
    handler=localStaffPreview(root);const edited=(await request(`records/${id}/payments`)).data.payments;assert.equal(edited.length,1);assert.equal(edited[0].vendor_id,secondVendor.id);assert.equal(edited[0].amount,40);
    assert.equal(edited[0].comment,editValues.comment);assert.equal(edited[0].status,'pending');assert.equal((await request('payments')).data.payments[0].net_paid,0);
    let revision=edited[0].updated_at;
    for(const status of ['refunded','paid']){
      const changed=await patch(editPath,{...editValues,status,updatedAt:revision});assert.equal(changed.status,200);revision=changed.data.payment.updated_at;
      assert.equal((await request('payments')).data.payments[0].net_paid,status==='paid'?40:-40);
    }
    const savedIds=[];
    for(const status of ['new','confirmed','pending_pickup','in_progress','completed','cancelled']){
      const {data:{record}}=await request('records',{name:'Shipment '+status,phone:'9000000000',message:'Local test shipment'});savedIds.push(record.id);
      const updated=await fetch(origin+'/api/internal/records/'+record.id,{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify({updatedAt:record.updatedAt,status})});assert.equal(updated.status,200);
    }
    handler=localStaffPreview(root);const all=(await request('payments')).data;
    assert.equal(all.total,7);for(const id of savedIds)assert.ok(all.payments.some(row=>row.shipment_id===id&&row.status==='not_recorded'));
    assert.equal((await request(`records/${created.data.record.id}/payments`)).data.payments.length,1);
    assert.equal((await request('records')).data.records.length,7);
    assert.equal((await patch(origin+'/api/internal/vendors/'+secondVendor.id,{action:'invalid'})).status,400);
    assert.equal((await patch(origin+'/api/internal/vendors/'+secondVendor.id,{action:'delete'})).status,200);
    handler=localStaffPreview(root);assert.ok(!(await request('vendors')).data.vendors.some(v=>v.id===secondVendor.id));
    const history=(await request(`records/${id}/payments`)).data.payments;
    assert.equal(history.length,1);assert.equal(history[0].royalt_vendors.name,'Updated vendor');assert.equal(history[0].amount,40);
    assert.equal((await request(`records/${id}/payments`,{...payment,vendorId:secondVendor.id,requestKey:randomUUID()})).status,400);
    assert.equal((await patch(editPath,{...editValues,margin:'7',status:'paid',updatedAt:revision})).status,200);
    assert.equal((await request('vendors',{name:'Updated vendor'})).status,201);
    assert.equal((await request(`records/${id}/payments`)).data.payments.length,1);
  }finally{server.closeAllConnections();await new Promise(resolve=>server.close(resolve));await fs.rm(root,{recursive:true,force:true});}
});
