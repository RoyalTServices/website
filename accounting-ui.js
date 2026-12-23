import {shipmentPricing,indiaDate} from './accounting-math.js';

export async function receiptsPage(target,ctx){
  const {api,esc,money,table,pager,page,isCurrent}=ctx,data=await api('/api/internal/receipts?'+new URLSearchParams({page}));if(!isCurrent())return;
  target.innerHTML='<section class="panel accounting-overview"><div class="panel-heading"><h2>All shipment receipts</h2></div>'+table(['Reference / customer','Total Value (INR)','Receipt status'],data.records.map(r=>{
    const price=shipmentPricing(r);
    return [esc(r.reference)+'<small>'+esc(r.name)+'</small>',price.totalValue===null?'Not set':money(price.totalValue)+'<small>'+esc(price.perKg)+' / kg × '+esc(r.weight)+' kg</small>',`<select data-receipt-id="${esc(r.id)}" aria-label="Receipt status for ${esc(r.reference)}"><option value="pending" ${r.receiptStatus!=='received'?'selected':''}>Pending</option><option value="received" ${r.receiptStatus==='received'?'selected':''}>Received</option></select>`];
  }))+pager(data.total)+'</section>';
  ctx.bindPager(target);
  target.querySelectorAll('[data-receipt-id]').forEach(field=>field.addEventListener('change',async()=>{
    const record=data.records.find(r=>r.id===field.dataset.receiptId);field.disabled=true;
    try{await api('/api/internal/records/'+record.id+'/receipt',{method:'PATCH',body:JSON.stringify({receiptStatus:field.value,updatedAt:record.updatedAt})});await ctx.refresh();}
    catch(e){field.value=record.receiptStatus||'pending';ctx.error(e);}finally{field.disabled=false;}
  }));
}

export async function profitLossPage(target,ctx){
  const {api,money,esc,table,pager,page,from,to,reportSearch='',reportSort='date_desc',input,select,isCurrent}=ctx;
  const data=await api('/api/internal/profit-loss?'+new URLSearchParams({page,from,to,q:reportSearch,sort:reportSort}));if(!isCurrent())return;
  target.innerHTML='<section class="metrics accounting-metrics profit-summary" aria-label="Profit and loss totals">'+
    [['cost','Total cost'],['profit','Profit'],['loss','Loss'],['margin','Total margin']].map(([key,label])=>'<div class="metric"><span>'+label+'</span><strong>'+money(data.summary[key])+'</strong></div>').join('')+'</section>'+'<section class="panel content-panel"><h2>Search and filter</h2><form id="profit-filter"><div class="profit-filter-scroll"><div class="form-grid profit-filters">'+input('from','From date',from,'date')+input('to','To date',to,'date')+input('reportSearch','Search',reportSearch,'search','maxlength="200" placeholder="Reference, customer, destination, service or date"')+select('reportSort','Sort by',{date_desc:'Latest payment date',date_asc:'Oldest payment date',margin_desc:'Highest margin',margin_asc:'Lowest margin',cost_desc:'Highest cost',cost_asc:'Lowest cost'},reportSort)+'</div></div><button class="primary" type="submit">Search</button></form></section><section class="panel accounting-overview"><div class="panel-heading"><h2>Profit / Loss by reference</h2></div><p class="panel-note">Cost is the saved payment amount. Cost and manually entered margins are grouped by shipment reference. The date range uses payment booking dates. Totals reflect the date and search filters and include saved costs and margins for all payment statuses.</p>'+table(['Reference / customer','Latest date','Cost (INR)','Margin (INR)'],data.rows.map(r=>[esc(r.reference)+'<small>'+esc(r.name)+' · '+esc(r.entryCount)+' entries</small>',esc(r.date),money(r.cost),money(r.margin)+'<small>'+(r.margin>0?'Profit':r.margin<0?'Loss':'Break even')+'</small>']))+pager(data.total)+'</section>';
  ctx.bindPager(target);target.querySelector('#profit-filter').addEventListener('submit',event=>{event.preventDefault();const values=Object.fromEntries(new FormData(event.target));if(values.from&&values.to&&values.from>values.to){ctx.error(Error('From date must not be after To date.'));return;}ctx.setDates(values.from,values.to,values.reportSearch.trim(),values.reportSort);});
}

export async function paymentComposer(ctx,{record=null,entry=null}={}){
  const {api,modal,esc,fields,input,select,textarea,form,bind}=ctx;
  const options=await api('/api/internal/shipment-options?page=0');
  let optionPage=0,loaded=options.records.length,selected=record,selectionRevision=0;
  const references={'':'Select reference number',...Object.fromEntries(options.records.map(r=>[r.id,r.reference]))};
  if(record)references[record.id]=record.reference;
  const defaults={paymentAmount:entry?.amount??'',manualMargin:entry?.manual_margin??entry?.margin??0,bookingDate:entry?.booking_date||indiaDate(),method:entry?.method||'',transactionReference:entry?.transaction_reference||''};
  const el=modal(entry?'Edit payment':'Record payment',form(
    select('referenceId','Reference number',references,record?.id||'').replace('<select name="referenceId">','<select name="referenceId" required '+(entry?'disabled':'')+'>')+
    '<button type="button" class="secondary" id="more-payment-references" '+(entry||loaded>=options.total?'hidden':'')+'>Load more references</button>'+
    '<div class="form-grid">'+input('customerName','Customer name','','text','readonly')+input('destination','Destination','','text','readonly')+input('perKg','Per KG (INR)','','text','readonly')+input('weight','Weight (Kgs)','','text','readonly')+
    '<label>Total Value (INR)<output name="totalValue" class="payment-total"></output></label></div><p id="payment-price-hint" role="status"></p>'+
    fields([['paymentAmount','Payment amount (INR)','number','required min="0.01" max="99999999" step="0.01"']],defaults)+
    '<label>Difference amount (INR)<output name="differenceAmount" class="payment-total" aria-live="polite"></output></label>'+
    fields([['manualMargin','Margin (INR)','number','required min="-99999999" max="99999999" step="0.01"'],['bookingDate','Payment booking date','date','required'],['method','Payment method','text','required maxlength="50" '+(entry?'readonly':'')],['transactionReference','Transaction reference','text','maxlength="150" '+(entry?'readonly':'')]],defaults)+
    select('status','Status',{paid:'Paid',pending:'Pending',refunded:'Refunded'},entry?.status||'paid')+textarea('comment','Comment',entry?.comment||''),entry?'Save payment changes':'Record payment'));
  const f=el.querySelector('form'),hint=el.querySelector('#payment-price-hint');
  const difference=()=>{
    const total=selected?shipmentPricing(selected).totalValue:null,amount=Number(f.elements.paymentAmount.value);
    f.elements.differenceAmount.value=total!==null&&f.elements.paymentAmount.value!==''&&Number.isFinite(amount)?((Math.round(total*100)-Math.round(amount*100))/100).toFixed(2):'';
  };
  const show=()=>{
    const price=selected?shipmentPricing(selected):{perKg:null,totalValue:null};
    for(const key of ['customerName','destination','perKg','weight'])f.elements[key].value=selected?key==='customerName'?selected.name:key==='perKg'?price.perKg??'':selected[key]??'':'';
    f.elements.totalValue.value=price.totalValue===null?'':price.totalValue.toFixed(2);
    hint.textContent=selected&&price.totalValue===null?'Set Per KG and weight in Shipments before recording this payment.':'';difference();
  };
  show();f.elements.paymentAmount.addEventListener('input',difference);
  f.elements.referenceId.addEventListener('change',async()=>{
    const revision=++selectionRevision,id=f.elements.referenceId.value;selected=null;show();if(!id)return;
    try{const data=await api('/api/internal/records/'+id);if(revision!==selectionRevision||!el.open||el.querySelector('form')!==f)return;selected=data.record;show();}catch(e){if(el.querySelector('form')===f)hint.textContent=e.message;}
  });
  el.querySelector('#more-payment-references').addEventListener('click',async event=>{
    const button=event.currentTarget;button.disabled=true;
    try{const data=await api('/api/internal/shipment-options?'+new URLSearchParams({page:optionPage+1}));if(el.querySelector('form')!==f)return;optionPage++;
      for(const r of data.records){if([...f.elements.referenceId.options].some(o=>o.value===r.id))continue;const option=document.createElement('option');option.value=r.id;option.textContent=r.reference;f.elements.referenceId.append(option);}loaded+=data.records.length;button.hidden=loaded>=data.total;
    }catch(e){hint.textContent=e.message;}finally{button.disabled=false;}
  });
  const key=crypto.randomUUID();bind(f,async values=>{
    if(!selected||f.elements.referenceId.value!==selected.id)throw Error('Select a shipment reference.');
    if(shipmentPricing(selected).totalValue===null)throw Error('Set Per KG and weight in Shipments first.');
    const payload={...values,accountingMode:true,requestKey:key,shipmentUpdatedAt:selected.updatedAt,...(entry?{updatedAt:entry.updated_at||entry.created_at||entry.paid_at}:{})};
    await api('/api/internal/records/'+selected.id+'/payments'+(entry?'/'+entry.id:''),{method:entry?'PATCH':'POST',body:JSON.stringify(payload)});
    await ctx.openHistory(selected);await ctx.refresh();
  });
}

export async function paymentHistory(record,ctx,editId=null){
  const {api,modal,esc,money,table}=ctx,data=await api('/api/internal/records/'+record.id+'/payments');
  if(editId){const entry=data.payments.find(p=>p.id===editId);if(!entry)throw Error('Payment not found. Refresh the list.');return paymentComposer(ctx,{record,entry});}
  const price=shipmentPricing(record);
  const el=modal('View payments','<p><strong>'+esc(record.reference)+'</strong> · '+esc(record.name)+'</p><dl class="record-fields"><div><dt>Destination</dt><dd>'+esc(record.destination)+'</dd></div><div><dt>Per KG</dt><dd>'+(price.perKg===null?'Not set':money(price.perKg))+'</dd></div><div><dt>Weight</dt><dd>'+esc(record.weight)+' Kgs</dd></div><div><dt>Total Value</dt><dd>'+(price.totalValue===null?'Not set':money(price.totalValue))+'</dd></div></dl>'+table(['Action','Date / method','Payment amount','Difference','Margin','Status / comment'],data.payments.map(p=>[
    '<button class="secondary" data-edit-ledger="'+esc(p.id)+'">Edit</button>',esc(p.booking_date||String(p.paid_at||'').slice(0,10))+'<small>'+esc(p.method)+(p.royalt_vendors?.name?' · '+esc(p.royalt_vendors.name):'')+'</small>',money(p.amount),p.difference_amount==null?'—':money(p.difference_amount),p.manual_margin==null&&p.margin==null?'—':money(p.manual_margin??p.margin),esc(p.status)+'<small class="payment-comment">'+esc(p.comment)+'</small>'
  ]))+'<button id="add-reference-payment" class="primary">Record payment</button>');
  el.querySelector('#add-reference-payment').addEventListener('click',()=>paymentComposer(ctx,{record}).catch(ctx.error));
  el.querySelectorAll('[data-edit-ledger]').forEach(button=>button.addEventListener('click',()=>paymentComposer(ctx,{record,entry:data.payments.find(p=>p.id===button.dataset.editLedger)}).catch(ctx.error)));
}
