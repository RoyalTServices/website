import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import {randomUUID} from 'node:crypto';
import {shipmentPricing,accountingPayment,profitLossReport,shipmentReportCost} from '../accounting-math.js';
import {localStaffPreview} from '../local-staff-preview.mjs';

test('Per KG times weight calculates exact paise and never reuses old declared values',()=>{
  assert.deepEqual(shipmentPricing({perKg:'100.10',weight:'2.555'}),{perKg:100.1,totalValue:255.76});
  assert.equal(shipmentPricing({declaredValue:5000,weight:2}).totalValue,null);
  for(const values of [{perKg:-1,weight:2},{perKg:'1.001',weight:2},{perKg:10,weight:0},{perKg:10,weight:'1.0001'},{perKg:99999999,weight:2}])assert.throws(()=>shipmentPricing(values));
  const payment=accountingPayment({paymentAmount:800,manualMargin:-25},{perKg:500,weight:2});assert.equal(payment.difference_amount,200);assert.equal(payment.manual_margin,200);
});

test('profit/loss totals saved margins across references with inclusive booking-date filters',()=>{
  const records=[{id:'a',reference:'RT-A',name:'A'},{id:'b',reference:'RT-B',name:'B'}];
  const entries=[{shipment_id:'a',amount:800.15,manual_margin:100,booking_date:'2026-12-22'},{shipment_id:'a',amount:200.1,manual_margin:-25,booking_date:'2026-12-23'},{shipment_id:'b',amount:50,margin:-50,booking_date:'2026-12-23'}];
  const all=profitLossReport(records,entries);assert.equal(all.total,2);assert.equal(all.summary.cost,1050.25);assert.equal(all.rows.find(r=>r.reference==='RT-A').cost,1000.25);assert.equal(all.summary.margin,25);assert.equal(all.summary.profit,75);assert.equal(all.summary.loss,50);
  const filtered=profitLossReport(records,entries,{from:'2026-12-23',to:'2026-12-23'});assert.equal(filtered.summary.margin,-75);assert.equal(filtered.summary.cost,250.1);
});

test('report searches and sorts the full result before pagination and summarizes only matches',()=>{
 const records=Array.from({length:55},(_,i)=>({id:String(i),reference:'RT-'+i,name:'Customer '+i,destination:i===54?'London':'Paris'}));
 const entries=records.map((r,i)=>({shipment_id:r.id,amount:100+i,manual_margin:i-10,booking_date:'2026-12-23'}));
 assert.equal(profitLossReport(records,entries,{sort:'margin_desc'}).rows[0].reference,'RT-54');
 assert.equal(profitLossReport(records,entries,{sort:'margin_asc'}).rows[0].margin,-10);
 assert.equal(profitLossReport(records,entries,{sort:'cost_desc'}).rows[0].cost,154);
 assert.equal(profitLossReport(records,entries,{sort:'cost_asc'}).rows[0].cost,100);
 const filtered=profitLossReport(records,entries,{q:'lOnDoN',sort:'margin_desc'});assert.equal(filtered.total,1);assert.equal(filtered.summary.margin,44);assert.equal(filtered.summary.cost,154);
 assert.equal(profitLossReport(records,entries,{q:'Customer 54'}).total,1);
 assert.equal(profitLossReport(records,entries,{q:'RT-54'}).total,1);
 assert.equal(profitLossReport(records,entries,{sort:'margin_desc',page:1}).rows.length,5);
 assert.deepEqual(profitLossReport(records,entries,{q:'missing'}).summary,{income:0,cost:0,margin:0,profit:0,loss:0});
});

test('local shipment pricing, receipts, reference payments, editing and date reports persist without losing old fields',async()=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'royalt-accounting-'));let handler=localStaffPreview(root);
  const server=http.createServer((req,res)=>handler(req,res,new URL(req.url,'http://localhost').pathname));await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const base=`http://127.0.0.1:${server.address().port}/api/internal/`;
  const call=async(route,body,method=body?'POST':'GET')=>{const r=await fetch(base+route,{method,headers:{'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined});return {status:r.status,data:await r.json()};};
  try{
    const created=await call('records',{name:'Accounting customer',phone:'9000000000',message:'Parcel',perKg:'500',weight:'2',declaredValue:'1234'});assert.equal(created.status,201);
    const record=created.data.record,id=record.id;assert.equal(record.totalValue,1000);assert.equal(record.declaredValue,1234);
    assert.equal((await call('receipts')).data.records[0].receiptStatus,'pending');assert.equal((await call('shipment-options')).data.records[0].id,id);
    assert.equal((await call(`records/${id}/receipt`,{receiptStatus:'received',receiptReference:'RECEIPT-1',updatedAt:record.updatedAt},'PATCH')).status,200);
    const current=(await call(`records/${id}`)).data.record;
    const values={accountingMode:true,paymentAmount:'800',manualMargin:'50',bookingDate:'2026-12-23',method:'UPI',status:'paid',comment:'Accounting note',requestKey:randomUUID(),shipmentUpdatedAt:current.updatedAt,totalValue:9999};
    assert.equal((await call(`records/${id}/payments`,{...values,shipmentUpdatedAt:'old'})).status,409);
    assert.equal((await call(`records/${id}/payments`,values)).status,201);
    handler=localStaffPreview(root);const saved=(await call(`records/${id}/payments`)).data.payments[0];assert.equal(saved.amount,800);assert.equal(saved.shipment_total,1000);assert.equal(saved.difference_amount,200);assert.equal(saved.manual_margin,200);
    const report=(await call('profit-loss?from=2026-12-23&to=2026-12-23')).data;assert.equal(report.summary.income,1000);assert.equal(report.summary.margin,200);assert.equal(report.summary.cost,800);assert.equal(report.rows[0].reference,current.reference);assert.equal((await call('profit-loss?q=does-not-exist')).data.total,0);assert.equal((await call('profit-loss?q='+encodeURIComponent(current.reference)+'&sort=margin_desc')).data.total,1);
    assert.equal((await call('profit-loss?from=2026-12-24')).data.total,0);assert.equal((await call('profit-loss?from=2026-12-24&to=2026-12-20')).status,400);
    assert.equal((await call(`records/${id}/payments/${saved.id}`,{...values,paymentAmount:'900',manualMargin:'-25',updatedAt:saved.updated_at||saved.paid_at},'PATCH')).status,200);
    const edited=(await call(`records/${id}/payments`)).data.payments;assert.equal(edited.length,1);assert.equal(edited[0].difference_amount,100);assert.equal((await call('profit-loss')).data.summary.margin,100);
    const unchanged=(await call(`records/${id}`)).data.record;assert.equal(unchanged.receiptStatus,'received');assert.equal(unchanged.declaredValue,1234);assert.equal(unchanged.totalValue,1000);
  }finally{server.closeAllConnections();await new Promise(resolve=>server.close(resolve));await fs.rm(root,{recursive:true,force:true});}
});

 test('vendor totals and customer charges determine margin in exact paise',()=>{
 const p=accountingPayment({vendorName:'Vendor A',vendorSubTotal:'800.10',vendorExtraCharges:'49.90',extraCharges:'100.25',manualMargin:'999999'},{perKg:'500',weight:'2'});
 assert.equal(p.amount,850);assert.equal(p.manual_margin,250.25);assert.equal(p.vendor_name,'Vendor A');assert.equal(p.extra_charges,49.9);
 assert.equal(accountingPayment({vendorSubTotal:1200,vendorExtraCharges:0,extraCharges:0},{perKg:500,weight:2}).manual_margin,-200);
 assert.throws(()=>accountingPayment({vendorSubTotal:800,vendorExtraCharges:-1},{perKg:500,weight:2}));
 });

test('income counts received values once, even across multiple vendor costs or no costs',()=>{
 const shipments=[{id:'a',reference:'A',receiptStatus:'received',totalValue:25000},{id:'b',reference:'B',receiptStatus:'received',totalValue:10.25,createdAt:'2026-12-02'},{id:'c',reference:'C',receiptStatus:'pending',totalValue:100}];
 const entries=[{shipment_id:'a',booking_date:'2026-12-01',amount:18000,manual_margin:200},{shipment_id:'a',booking_date:'2026-12-02',amount:1000,margin:0}];
 assert.equal(shipmentReportCost(entries),19000);
 assert.equal(shipmentReportCost([]),null);
 assert.equal(profitLossReport(shipments,entries).summary.income,25010.25);
 assert.equal(profitLossReport(shipments,entries,{to:'2026-12-01'}).summary.income,0);
 assert.equal(profitLossReport(shipments,entries,{q:'B'}).summary.income,10.25);
});
