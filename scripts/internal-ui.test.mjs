import test from 'node:test';
import assert from 'node:assert/strict';
import {Window} from 'happy-dom';
import {seller as billingSeller} from './fixtures/billing.mjs';
const id='11111111-1111-4111-8111-111111111111';
const record={id,reference:'RT-20261014-1234567890ABCDEF',status:'new',trackingStatus:'pending',name:'Test customer',email:'test@example.com',phone:'9000000000',weight:2,perKg:500,totalValue:1000,receiptStatus:'pending',origin:'India',destination:'London',service:'International courier',dimensions:{length:10,width:10,height:10},receiver:{},sender:{},shippingCost:60,sellingPrice:100,history:[],updatedAt:'2026-10-14T00:00:00Z'};
async function waitFor(condition){for(let i=0;i<100;i++){if(condition())return;await new Promise(r=>setTimeout(r,5));}throw Error('UI update did not complete.');}
async function mount(role,{confirmed=false,enquiry=null,initialVendors=[],noPayments=false,initialPayments=null}={}) {
  const window=new Window({url:'https://royalt.test/internal'}),previous={document:globalThis.document,window:globalThis.window,history:globalThis.history,location:globalThis.location,fetch:globalThis.fetch,FormData:globalThis.FormData};
  window.document.body.innerHTML='<div id="internal-app"></div>';Object.assign(globalThis,{document:window.document,window,history:window.history,location:window.location,FormData:window.FormData});const calls=[];
  const vendors=[...initialVendors];
  globalThis.fetch=async(url,options={})=>{const path=new URL(url,'https://royalt.test').pathname;calls.push({path,url:String(url),options});let data={};
    if(path.endsWith('/session'))data={user:role?{id,email:'staff@example.com',role}:null};
    else if(path.endsWith('/invite'))data={inviteUrl:'https://royalt.test/internal?token_hash=private-example&type=invite'};
    else if(path.endsWith('/summary'))data={counts:{shipments:1,pending:1,inTransit:0,delivered:0,exceptions:0},recent:enquiry?[enquiry]:[]};
    else if(path.endsWith('/receipts')||path.endsWith('/shipment-options'))data={records:[record],total:1};
    else if(path.endsWith('/profit-loss'))data={rows:[{shipmentId:id,reference:record.reference,name:record.name,date:'2026-12-23',cost:800,margin:50,entryCount:1}],total:1,summary:{income:1000,cost:800,margin:50,profit:50,loss:0}};
    else if(path.endsWith('/records'))data=options.method==='POST'?{record}:{records:[record],total:1};
    else if(path.endsWith('/records/'+id))data={record};
    else if(path.startsWith('/api/internal/vendors/')&&options.method==='PATCH'){const index=vendors.findIndex(v=>path.endsWith('/'+v.id));if(index>=0)vendors.splice(index,1);data={ok:true};}
    else if(path.endsWith('/vendors')){if(options.method==='POST'){const v={id,name:JSON.parse(options.body).name,created_at:'2026-12-22'};vendors.push(v);data={vendor:v};}else data={vendors};}
    else if(path==='/api/internal/payments')data={payments:[{id,shipment_id:id,amount:noPayments?null:20,status:noPayments?'not_recorded':'paid',payment_count:noPayments?0:1,net_paid:noPayments?0:20,outstanding:noPayments?100:80,totalValue:1000,perKg:500,differenceAmount:noPayments?1000:980,manualMargin:noPayments?null:50,method:noPayments?'':'UPI',royalt_shipments:{reference:record.reference,royalt_customers:{name:record.name}}}],total:1};
    else if(path.endsWith('/payments'))data={payments:initialPayments??[{amount:20,status:'paid',method:'UPI'},{amount:5,status:'refunded',method:'UPI'}]};
    else if(path.endsWith('/documents'))data={documents:[]};
    else if(path.endsWith('/events'))data={events:[]};
    else if(path.endsWith('/enquiries'))data={enquiries:enquiry?[enquiry]:[],total:enquiry?1:0};
    else if(path.endsWith('/customers'))data={customers:[],total:0};
    else if(path.endsWith('/rates'))data={files:[{name:'2026-10-16-rates.xlsx',createdAt:'2026-10-16',active:true}]};
    else if(path.endsWith('/business-settings'))data={settings:billingSeller,updatedAt:'2026-10-17T00:00:00Z'};
    else if(path.endsWith('/invoices'))data={invoices:[],total:0};
    else if(path.endsWith('/invoice'))data={invoice:null,settings:billingSeller,settingsUpdatedAt:'2026-10-17T00:00:00Z',shipment:{...record,reference:record.reference,currency:'INR',updated_at:record.updatedAt,selling_price:118,service:'Courier service',booking_status:confirmed?'confirmed':'new',royalt_customers:{name:record.name,billing_address:{address:'Test billing address',stateCode:'27'}}}};
    return new Response(JSON.stringify(data),{status:200,headers:{'Content-Type':'application/json'}});
  };
  await import('../internal.js?ui='+Math.random());
  return {window,calls,close(){Object.assign(globalThis,previous);window.happyDOM.abort();}};
}
test('staff UI creates bookings, edits package details and opens payment/document/history workflows',async()=>{
  const {window,calls,close}=await mount('staff');const d=window.document;
  try {
    assert.equal(d.querySelector('[data-tab=staff]'),null);assert.match(d.querySelector('.metrics').textContent,/Delayed \/ exception/);
    d.querySelector('#add').click();let f=d.querySelector('dialog form');f.elements.name.value='Test customer';f.elements.phone.value='9000000000';f.elements.message.value='Parcel';f.elements.weight.value='2';f.elements.perKg.value='500';f.elements.namedItem('length').value='10';
    f.dispatchEvent(new window.Event('submit',{bubbles:true,cancelable:true}));await waitFor(()=>d.querySelector('#payments'));
    const booking=JSON.parse(calls.find(c=>c.path.endsWith('/records')&&c.options.method==='POST').options.body);assert.equal(booking.dimensions.length,'10');assert.ok(booking.requestKey);
    f=d.querySelector('dialog form');assert.equal(f.elements.shippingCost,undefined);assert.equal(f.elements.sellingPrice,undefined);f.elements.receiverName.value='Recipient';f.dispatchEvent(new window.Event('submit',{bubbles:true,cancelable:true}));await waitFor(()=>calls.some(c=>c.options.method==='PATCH'));
    const patch=JSON.parse(calls.find(c=>c.options.method==='PATCH').options.body);assert.equal(patch.receiver.name,'Recipient');assert.equal(patch.updatedAt,record.updatedAt);assert.equal(patch.shippingCost,undefined);assert.equal(patch.sellingPrice,undefined);
    await waitFor(()=>d.querySelector('#payments')&&!d.querySelector('dialog form button[type=submit]').disabled);d.querySelector('#payments').click();await waitFor(()=>d.querySelector('#add-reference-payment'));assert.match(d.querySelector('dialog').textContent,/1,000\.00/);
    d.querySelector('dialog [data-close]').click();d.querySelector('[data-tab=shipments]').click();await waitFor(()=>d.querySelector('[data-record]'));d.querySelector('[data-record]').click();await waitFor(()=>d.querySelector('#documents'));d.querySelector('#documents').click();await waitFor(()=>d.querySelector('dialog input[type=file]'));assert.equal(d.querySelector('dialog input[type=file]').accept,'application/pdf');
  } finally {close();}
});
test('admin UI includes the invitation workflow without offering public registration',async()=>{
  const {window,calls,close}=await mount('admin');const d=window.document;
  try {d.querySelector('[data-tab=staff]').click();await waitFor(()=>d.querySelector('#staff-content [name=email]'));const f=d.querySelector('#staff-content form');f.elements.email.value='invited@example.com';f.dispatchEvent(new window.Event('submit',{bubbles:true,cancelable:true}));await waitFor(()=>calls.some(c=>c.path.endsWith('/invite')));await waitFor(()=>d.querySelector('#staff-invitation'));assert.match(d.querySelector('#staff-invitation').href,/token_hash=private-example/);assert.ok(!calls.some(c=>c.path.endsWith('/setup')));}
  finally {close();}
});

test('Receipts replaces Vendors and saves Received or Pending in the site dropdown',async()=>{
 const {window,calls,close}=await mount('staff');const d=window.document;
 try{assert.equal(d.querySelector('[data-tab=vendors]'),null);assert.ok(d.querySelector('[data-tab=profitLoss]'));d.querySelector('[data-tab=receipts]').click();await waitFor(()=>d.querySelector('[data-receipt-id]'));
 const select=d.querySelector('[data-receipt-id]');assert.equal(select.value,'pending');select.value='received';select.dispatchEvent(new window.Event('change'));await waitFor(()=>d.querySelector('dialog [name=receiptReference]'));const receiptForm=d.querySelector('dialog form');receiptForm.elements.receiptReference.value='RCPT-123';assert.match(receiptForm.elements.receiptFile.accept,/image\/png/);receiptForm.dispatchEvent(new window.Event('submit',{bubbles:true,cancelable:true}));await waitFor(()=>calls.some(c=>c.path.endsWith('/receipt')&&c.options.method==='PATCH'));assert.equal(JSON.parse(calls.find(c=>c.path.endsWith('/receipt')&&c.options.method==='PATCH').options.body).receiptStatus,'received');}
 finally{close();}
});

test('Payments reference dropdown fills shipment values and computes difference with calculated margin',async()=>{
 const {window,calls,close}=await mount('staff');const d=window.document;
 try{d.querySelector('[data-tab=payments]').click();await waitFor(()=>d.querySelector('[data-payment-shipment]'));d.querySelector('#add').click();await waitFor(()=>d.querySelector('dialog [name=referenceId]'));
 const f=d.querySelector('dialog form');f.elements.referenceId.value=id;f.elements.referenceId.dispatchEvent(new window.Event('change'));await waitFor(()=>f.elements.customerName.value==='Test customer');
 assert.equal(f.elements.destination.value,'London');assert.equal(f.elements.perKg.value,'500');assert.equal(f.elements.weight.value,'2');assert.equal(f.elements.totalValue.value,'1000.00');assert.equal(f.elements.totalValue.tagName,'OUTPUT');assert.equal(f.elements.customerName.readOnly,true);
 f.elements.vendorSubTotal.value='800';f.elements.vendorSubTotal.dispatchEvent(new window.Event('input'));assert.equal(f.elements.differenceAmount.value,'200.00');assert.equal(f.elements.manualMargin,undefined);f.elements.method.value='UPI';f.elements.comment.value='Receipt note';f.dispatchEvent(new window.Event('submit',{bubbles:true,cancelable:true}));
 await waitFor(()=>calls.some(c=>c.path.endsWith('/'+id+'/payments')&&c.options.method==='POST'));const body=JSON.parse(calls.find(c=>c.path.endsWith('/'+id+'/payments')&&c.options.method==='POST').options.body);assert.equal(body.accountingMode,true);assert.equal(body.vendorSubTotal,'800');assert.equal(body.manualMargin,undefined);assert.equal(body.comment,'Receipt note');assert.ok(body.requestKey);}
 finally{close();}
});

test('Profit/Loss shows saved margin totals and sends an inclusive payment-date search',async()=>{
 const {window,calls,close}=await mount('staff');const d=window.document;
 try{d.querySelector('[data-tab=profitLoss]').click();await waitFor(()=>d.querySelector('#profit-filter'));assert.match(d.querySelector('#staff-content').textContent,/Total margin/);assert.match(d.querySelector('#staff-content').textContent,/RT-20261014/);
 const f=d.querySelector('#profit-filter');f.elements.from.value='2026-12-01';f.elements.to.value='2026-12-23';f.elements.reportSearch.value='Test customer';f.elements.reportSort.value='margin_desc';f.dispatchEvent(new window.Event('submit',{bubbles:true,cancelable:true}));await waitFor(()=>calls.filter(c=>c.path.endsWith('/profit-loss')).length===2);assert.equal(d.querySelector('#add').hidden,true);const query=new URL(calls.filter(c=>c.path.endsWith('/profit-loss')).at(-1).url,'https://royalt.test').searchParams;assert.equal(query.get('q'),'Test customer');assert.equal(query.get('sort'),'margin_desc');}
 finally{close();}
});

test('themed dropdowns and calendar toggle, select values and dismiss without submitting',async()=>{
 const {window,calls,close}=await mount('staff');const d=window.document;
 try{
   d.querySelector('[data-tab=receipts]').click();await waitFor(()=>d.querySelector('.staff-control-button'));
   let button=d.querySelector('.staff-control-button');button.click();assert.ok(d.querySelector('[role=listbox]'));button.click();assert.equal(d.querySelector('.staff-popup'),null);
   button.click();[...d.querySelectorAll('[role=option]')].find(b=>b.textContent==='Received').click();await waitFor(()=>d.querySelector('dialog [name=receiptReference]'));d.querySelector('dialog [data-close]').click();
   assert.equal(d.querySelector('.staff-popup'),null);
   d.querySelector('[data-tab=profitLoss]').click();await waitFor(()=>d.querySelector('.staff-date-button'));
   assert.match(d.querySelector('#staff-content').textContent,/Total cost.*Total income/);assert.match(d.querySelector('#staff-content').textContent,/800\.00/);
   const reportCalls=calls.filter(c=>c.path.endsWith('/profit-loss')).length;button=d.querySelector('.staff-date-button');button.click();assert.ok(d.querySelector('.staff-calendar'));button.click();assert.equal(d.querySelector('.staff-calendar'),null);
   button.click();d.querySelector('.calendar-grid button').click();assert.match(d.querySelector('[name=from]').value,/^\d{4}-\d{2}-01$/);assert.equal(d.querySelector('.staff-calendar'),null);
   button.click();d.querySelector('h1').click();assert.equal(d.querySelector('.staff-calendar'),null);
   button.click();button.dispatchEvent(new window.KeyboardEvent('keydown',{key:'Escape',bubbles:true}));assert.equal(d.querySelector('.staff-calendar'),null);
   assert.equal(calls.filter(c=>c.path.endsWith('/profit-loss')).length,reportCalls);
 }finally{close();}
});

test('shipment and payment dates share the themed toggle calendar without saving records',async()=>{
 const {window,calls,close}=await mount('staff');const d=window.document;
 try{
   d.querySelector('#add').click();await waitFor(()=>d.querySelector('dialog .staff-date-button'));
   let button=d.querySelector('dialog .staff-date-button');button.click();assert.ok(d.querySelector('.staff-calendar'));button.click();assert.equal(d.querySelector('.staff-calendar'),null);
   button.click();d.querySelector('.calendar-grid button').click();assert.match(d.querySelector('dialog [name=date]').value,/^\d{4}-\d{2}-01$/);assert.equal(d.querySelector('.staff-calendar'),null);assert.equal(d.querySelector('dialog').open,true);
   d.querySelector('dialog [data-close]').click();d.querySelector('[data-tab=payments]').click();await waitFor(()=>d.querySelector('[data-payment-shipment]'));d.querySelector('#add').click();await waitFor(()=>d.querySelector('dialog .staff-date-button'));
   button=d.querySelector('dialog .staff-date-button');button.click();assert.ok(d.querySelector('.staff-calendar'));button.click();assert.equal(d.querySelector('.staff-calendar'),null);
   button.click();d.querySelector('.calendar-grid button').click();assert.match(d.querySelector('dialog [name=bookingDate]').value,/^\d{4}-\d{2}-01$/);assert.equal(d.querySelector('.staff-calendar'),null);assert.equal(d.querySelector('dialog').open,true);
   assert.equal(calls.some(c=>['POST','PATCH'].includes(c.options.method)),false);
 }finally{close();}
});

test('dialogs close on backdrop clicks while inside clicks and drags ending outside keep them open',async()=>{
  const {window,calls,close}=await mount('staff');const d=window.document;
  try{
    d.querySelector('#add').click();const dialog=d.querySelector('dialog');
    dialog.getBoundingClientRect=()=>({left:100,top:100,right:500,bottom:500});
    const press=(target,x,y)=>target.dispatchEvent(new window.PointerEvent('pointerdown',{bubbles:true,clientX:x,clientY:y}));
    const click=(target,x,y)=>target.dispatchEvent(new window.MouseEvent('click',{bubbles:true,clientX:x,clientY:y}));
    press(dialog,120,120);click(dialog,120,120);assert.equal(dialog.open,true);
    press(dialog.querySelector('.dialog-body'),150,150);click(dialog,50,50);assert.equal(dialog.open,true);
    press(dialog,50,50);click(dialog,50,50);assert.equal(dialog.open,false);
    d.querySelector('#add').click();assert.equal(dialog.open,true);assert.equal(dialog.classList.contains('compact-dialog'),false);
    press(dialog,50,50);click(dialog,50,50);assert.equal(dialog.open,false);
    assert.equal(calls.some(c=>c.options.method==='POST'),false);
  }finally{close();}
});

test('payments lists a shipment without receipts and opens its payment form directly',async()=>{
  const {window,close}=await mount('staff',{noPayments:true});const d=window.document;
  try{
    d.querySelector('[data-tab=payments]').click();await waitFor(()=>d.querySelector('[data-payment-shipment]'));
    assert.match(d.querySelector('#staff-content').textContent,/Test customer/);assert.match(d.querySelector('#staff-content').textContent,/Total Value/);
    assert.equal(d.querySelector('[data-payment-shipment]').textContent,'Record payment →');
    d.querySelector('[data-payment-shipment]').click();await waitFor(()=>d.querySelector('dialog [name=referenceId]'));assert.equal(d.querySelector('dialog [name=totalValue]').tagName,'OUTPUT');assert.equal(d.querySelector('dialog input[name=totalValue]'),null);
  }finally{close();}
});

test('compact payment overview edits a saved payment with automatic difference and calculated margin',async()=>{
 const receipt={id,shipment_id:id,accounting_mode:true,manual_margin:50,shipment_total:1000,amount:800,status:'paid',comment:'Original note',method:'UPI',paid_at:'2026-12-22T00:00:00Z',booking_date:'2026-12-22'};
 const {window,calls,close}=await mount('staff',{initialPayments:[receipt]});const d=window.document;
 try{d.querySelector('[data-tab=payments]').click();await waitFor(()=>d.querySelector('[data-edit-shipment]'));assert.equal(d.querySelectorAll('.payment-overview th').length,3);d.querySelector('[data-edit-shipment]').click();await waitFor(()=>d.querySelector('dialog [name=vendorSubTotal]'));
 const f=d.querySelector('dialog form');assert.equal(f.elements.referenceId.disabled,true);assert.equal(f.elements.paymentAmount.value,'800.00');assert.equal(f.elements.manualMargin,undefined);assert.equal(f.elements.totalValue.tagName,'OUTPUT');f.elements.vendorSubTotal.value='900';f.elements.vendorSubTotal.dispatchEvent(new window.Event('input'));assert.equal(f.elements.differenceAmount.value,'100.00');assert.equal(f.elements.manualMargin,undefined);f.elements.status.value='pending';f.elements.comment.value='Updated note';f.dispatchEvent(new window.Event('submit',{bubbles:true,cancelable:true}));
 await waitFor(()=>calls.some(c=>c.options.method==='PATCH'&&c.path.endsWith('/payments/'+id)));const patch=JSON.parse(calls.find(c=>c.options.method==='PATCH').options.body);assert.equal(patch.vendorSubTotal,'900');assert.equal(patch.manualMargin,undefined);assert.equal(patch.status,'pending');assert.equal(patch.updatedAt,receipt.paid_at);assert.ok(!calls.some(c=>c.options.method==='POST'));}
 finally{close();}
});

test('staff can open Rate list, download the predefined template and select an updated Excel file',async()=>{
  const {window,close}=await mount('staff');const d=window.document;
  try{d.querySelector('[data-tab=rates]').click();await waitFor(()=>d.querySelector('.rate-management'));assert.equal(d.querySelector('.rate-management a[download]').getAttribute('href'),'/assets/royal-t-price-list-template.xlsx');assert.equal(d.querySelector('.rate-management input[type=file]').accept,'.xlsx');assert.match(d.querySelector('#staff-content').textContent,/Self managed/);assert.match(d.querySelector('#staff-content').textContent,/2026-10-16-rates.xlsx/);assert.ok(d.querySelector('#current-template'));}
  finally{close();}
});

test('billing navigation exposes defaults and invoice history while protecting admin-only settings edits',async()=>{
  const {window,calls,close}=await mount('staff');const d=window.document;
  try{
    d.querySelector('[data-tab=business]').click();await waitFor(()=>d.querySelector('.business-settings'));
    assert.ok(d.querySelector('.business-settings fieldset').disabled);assert.equal(d.querySelector('[name=gstin]').value,billingSeller.gstin);
    d.querySelector('[data-tab=invoices]').click();await waitFor(()=>d.querySelector('#find-invoices'));assert.match(d.querySelector('#staff-content').textContent,/No matching invoices/);
    d.querySelector('[data-tab=shipments]').click();await waitFor(()=>d.querySelector('[data-record]'));d.querySelector('[data-record]').click();await waitFor(()=>d.querySelector('#gst-invoice'));
    assert.ok(d.querySelector('[name=status] option[value=confirmed]'));d.querySelector('#gst-invoice').click();await waitFor(()=>d.querySelector('#record-dialog').textContent.includes('Confirm booking first'));
    assert.ok(!calls.some(c=>c.path.endsWith('/invoice')&&c.options.method==='POST'));
  }finally{close();}
});

test('administrator can save validated billing defaults without issuing an invoice',async()=>{
  const {window,calls,close}=await mount('admin');const d=window.document;
  try{d.querySelector('[data-tab=business]').click();await waitFor(()=>d.querySelector('.business-settings'));const f=d.querySelector('.business-settings form');assert.equal(f.querySelector('fieldset').disabled,false);f.dispatchEvent(new window.Event('submit',{bubbles:true,cancelable:true}));await waitFor(()=>calls.some(c=>c.path.endsWith('/business-settings')&&c.options.method==='POST'));const body=JSON.parse(calls.find(c=>c.path.endsWith('/business-settings')&&c.options.method==='POST').options.body);assert.equal(body.gstin,billingSeller.gstin);assert.equal(body.priceMode,'inclusive');assert.ok(body.updatedAt);}
  finally{close();}
});
test('confirmed booking opens GST form with inclusive prices; preview never allocates an invoice number',async()=>{
  const {window,calls,close}=await mount('staff',{confirmed:true});const d=window.document;
  try{d.querySelector('[data-tab=shipments]').click();await waitFor(()=>d.querySelector('[data-record]'));d.querySelector('[data-record]').click();await waitFor(()=>d.querySelector('#gst-invoice'));d.querySelector('#gst-invoice').click();await waitFor(()=>d.querySelector('#gst-invoice-form'));const f=d.querySelector('#gst-invoice-form');assert.equal(f.elements.priceMode.value,'inclusive');assert.match(d.querySelector('#invoice-totals').textContent,/118/);f.reportValidity=()=>true; /* happy-dom misreports decimal-step validity; calculation validation is tested independently. */ d.querySelector('#preview-gst').click();await waitFor(()=>d.querySelector('.draft-invoice-preview iframe'));assert.match(d.querySelector('.draft-invoice-preview iframe').srcdoc,/PREVIEW ONLY/);assert.ok(!calls.some(c=>c.path.endsWith('/invoice')&&c.options.method==='POST'));}
  finally{close();}
});

test('enquiry details show customer contacts and readable message without empty technical payload fields',async()=>{
  const enquiry={id,reference:'RT-ENQUIRY',type:'enquiry',status:'new',created_at:'2026-10-19T09:00:00Z',royalt_customers:{name:'Test customer',email:'customer@example.com',phone:'9000000000'},payload:{type:'enquiry',message:'Test <script>alert(1)</script>',service:'Domestic express',origin:'India',consent:true,weight:null,boxes:null,date:'',receiver:{name:'',phone:'',address:''},dimensions:{length:null,width:null,height:null}}};
  const {window,close}=await mount('admin',{enquiry});const d=window.document;
  try{d.querySelector('[data-enquiry]').click();const dialog=d.querySelector('dialog');assert.match(dialog.textContent,/Customer message/);assert.match(dialog.textContent,/customer@example.com/);assert.match(dialog.textContent,/9000000000/);assert.match(dialog.textContent,/Domestic express/);assert.match(dialog.textContent,/Test <script>/);assert.equal(dialog.querySelector('script'),null);assert.doesNotMatch(dialog.textContent,/null|chargedWeight|referenceEstimate|\{"name"/);}
  finally{close();}
});
test('password eye button toggles visibility without submitting or changing the entered password',async()=>{
  const {window,calls,close}=await mount(null);const d=window.document;
  try{const field=d.querySelector('[name=password]'),toggle=d.querySelector('[data-password-toggle]');assert.ok(toggle.querySelector('svg'));field.value='example-password';assert.equal(field.type,'password');toggle.click();assert.equal(field.type,'text');assert.equal(toggle.getAttribute('aria-label'),'Hide password');assert.equal(toggle.getAttribute('aria-pressed'),'true');toggle.click();assert.equal(field.type,'password');assert.equal(field.value,'example-password');assert.equal(calls.length,1);}
  finally{close();}
});

test('shipment deletion requires an admin and explicit confirmation',async()=>{
 for(const role of ['staff','admin']){
  const {window,calls,close}=await mount(role);const d=window.document;
  try{
   d.querySelector('[data-tab=shipments]').click();await waitFor(()=>d.querySelector('[data-record]'));
   d.querySelector('[data-record]').click();await waitFor(()=>d.querySelector('#gst-invoice'));
   const button=d.querySelector('#delete-shipment');
   if(role==='staff'){assert.equal(button,null);continue;}
   button.click();assert.ok(d.querySelector('#confirm-shipment-delete'));assert.ok(!calls.some(c=>c.path.endsWith('/delete')));
   d.querySelector('#confirm-shipment-delete [type=submit]').click();
   await waitFor(()=>calls.some(c=>c.path.endsWith('/delete')));
   const call=calls.find(c=>c.path.endsWith('/delete'));
   assert.equal(call.path,'/api/internal/records/'+id+'/delete');
   assert.deepEqual(JSON.parse(call.options.body),{reference:record.reference,updatedAt:record.updatedAt});
  }finally{close();}
 }
});
