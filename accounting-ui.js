import {shipmentPricing,indiaDate} from './accounting-math.js';

export async function receiptsPage(target,ctx){
  const {api,esc,money,table,pager,page,isCurrent}=ctx,data=await api('/api/internal/receipts?'+new URLSearchParams({page}));if(!isCurrent())return;
  target.innerHTML='<section class="panel accounting-overview"><div class="panel-heading"><h2>All shipment receipts</h2></div>'+table(['Reference / customer','Total Value (INR)','Receipt status'],data.records.map(r=>{
    const price=shipmentPricing(r);
    return [esc(r.reference)+'<small>'+esc(r.name)+'</small>'+ (r.receiptReference?'<small>Receipt: '+esc(r.receiptReference)+'</small>':''),price.totalValue===null?'Not set':money(price.totalValue)+'<small>'+esc(price.perKg)+' / kg × '+esc(r.weight)+' kg</small>',`<select data-receipt-id="${esc(r.id)}" aria-label="Receipt status for ${esc(r.reference)}"><option value="pending" ${r.receiptStatus!=='received'?'selected':''}>Pending</option><option value="received" ${r.receiptStatus==='received'?'selected':''}>Received</option></select><button type="button" class="secondary" data-receipt-edit="${esc(r.id)}">Receipt details / upload</button>`];
  }))+pager(data.total)+'</section>';
  ctx.bindPager(target);
  const editReceipt=async(record,status)=>{
    const {modal,input,form,bind}=ctx;
    const docs=await api('/api/internal/records/'+record.id+'/documents');
    const saved=docs.documents.filter(d=>d.kind==='receipt');
    const el=modal('Receipt details',form(
      '<p>'+esc(record.reference)+' · '+esc(record.name)+'</p>'+ctx.select('receiptStatus','Receipt status',{pending:'Pending',received:'Received'},status)+
      '<div id="received-details">'+input('receiptReference','Reference number',record.receiptReference||'','text','maxlength="150"')+
      '<label><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" aria-hidden="true"><path d="M12 16V3m-5 5 5-5 5 5M4 16v5h16v-5"/></svg> Upload image or PDF<input name="receiptFile" type="file" accept="application/pdf,image/jpeg,image/png"></label><p>PDF, JPG or PNG, up to 2 MB.</p></div>'+
      saved.map(d=>'<p><a target="_blank" rel="noopener" href="'+esc(d.url)+'">'+esc(d.file_name)+'</a></p>').join(''),'Save receipt'));
    const f=el.querySelector('form');
    const toggle=()=>{const received=f.elements.receiptStatus.value==='received';el.querySelector('#received-details').hidden=!received;f.elements.receiptReference.required=received;};
    toggle();f.elements.receiptStatus.addEventListener('change',toggle);
    let uploaded=null;f.elements.receiptFile.addEventListener('change',()=>{uploaded=null;});
    bind(f,async values=>{
      const file=f.elements.receiptFile.files[0];
      if(file&&values.receiptStatus==='received'&&!uploaded){
        if(!['application/pdf','image/png','image/jpeg'].includes(file.type)||file.size>2097152)throw Error('Choose a PDF, JPG or PNG up to 2 MB.');
        uploaded=await api('/api/internal/records/'+record.id+'/documents?'+new URLSearchParams({kind:'receipt',name:file.name}),{method:'POST',binary:true,headers:{'Content-Type':file.type},body:await file.arrayBuffer()});
      }
      await api('/api/internal/records/'+record.id+'/receipt',{method:'PATCH',body:JSON.stringify({receiptStatus:values.receiptStatus,receiptReference:values.receiptReference,receiptDocumentId:uploaded?.documentId||record.receiptDocumentId||null,updatedAt:record.updatedAt})});
      el.close();await ctx.refresh();
    });
  };
  target.querySelectorAll('[data-receipt-id]').forEach(field=>field.addEventListener('change',()=>{
    const record=data.records.find(r=>r.id===field.dataset.receiptId),status=field.value;field.value=record.receiptStatus||'pending';
    editReceipt(record,status).catch(ctx.error);
  }));
  target.querySelectorAll('[data-receipt-edit]').forEach(button=>button.addEventListener('click',()=>{
    const record=data.records.find(r=>r.id===button.dataset.receiptEdit);editReceipt(record,record.receiptStatus||'pending').catch(ctx.error);
  }));
}

export async function profitLossPage(target,ctx){
  const {api,money,esc,table,pager,page,from,to,reportSearch='',reportSort='date_desc',input,select,isCurrent}=ctx;
  const data=await api('/api/internal/profit-loss?'+new URLSearchParams({page,from,to,q:reportSearch,sort:reportSort}));if(!isCurrent())return;
  target.innerHTML='<section class="metrics accounting-metrics profit-summary" aria-label="Profit and loss totals">'+
    [['cost','Total cost'],['income','Total income'],['profit','Profit'],['loss','Loss'],['margin','Total margin']].map(([key,label])=>'<div class="metric"><span>'+label+'</span><strong>'+money(data.summary[key])+'</strong></div>').join('')+'</section>'+'<section class="panel content-panel"><h2>Search and filter</h2><form id="profit-filter"><div class="profit-filter-scroll"><div class="form-grid profit-filters">'+input('from','From date',from,'date')+input('to','To date',to,'date')+input('reportSearch','Search',reportSearch,'search','maxlength="200" placeholder="Reference, customer, destination, service or date"')+select('reportSort','Sort by',{date_desc:'Latest payment date',date_asc:'Oldest payment date',margin_desc:'Highest margin',margin_asc:'Lowest margin',cost_desc:'Highest cost',cost_asc:'Lowest cost'},reportSort)+'</div></div><button class="primary" type="submit">Search</button></form></section><section class="panel accounting-overview"><div class="panel-heading"><h2>Profit / Loss by reference</h2></div><p class="panel-note">Income counts each received shipment’s Total Value once, on its latest payment booking date or shipment date if no payment exists. Cost and margin use each payment’s booking date across all statuses.</p>'+table(['Reference / customer','Latest date','Cost (INR)','Income (INR)','Margin (INR)'],data.rows.map(r=>[esc(r.reference)+'<small>'+esc(r.name)+' · '+esc(r.entryCount)+' entries</small>',esc(r.date),money(r.cost),money(r.income),r.entryCount===0?'—':money(r.margin)+'<small>'+(r.margin>0?'Profit':r.margin<0?'Loss':'Break even')+'</small>']))+pager(data.total)+'</section>';
  ctx.bindPager(target);target.querySelector('#profit-filter').addEventListener('submit',event=>{event.preventDefault();const values=Object.fromEntries(new FormData(event.target));if(values.from&&values.to&&values.from>values.to){ctx.error(Error('From date must not be after To date.'));return;}ctx.setDates(values.from,values.to,values.reportSearch.trim(),values.reportSort);});
}

export async function paymentComposer(ctx,{record=null,entry=null}={}){
  const {api,modal,esc,fields,input,select,textarea,form,bind}=ctx;
  const options=await api('/api/internal/shipment-options?page=0');
  let optionPage=0,loaded=options.records.length,selected=record,selectionRevision=0;
  const references={'':'Select reference number',...Object.fromEntries(options.records.map(r=>[r.id,r.reference]))};
  if(record)references[record.id]=record.reference;
  const defaults={paymentAmount:entry?.amount??'',vendorName:entry?.vendor_name||entry?.royalt_vendors?.name||'',vendorSubTotal:entry?(entry.calculated_margin?entry.sub_total:Math.round((Number(entry.amount)-Number(entry.extra_charges||0))*100)/100):'',vendorExtraCharges:entry?.extra_charges??0,extraCharges:entry?.customer_extra_charges??0,bookingDate:entry?.booking_date||indiaDate(),method:entry?.method||'',transactionReference:entry?.transaction_reference||''};
  const el=modal(entry?'Edit payment':'Record payment',form(
    select('referenceId','Reference number',references,record?.id||'').replace('<select name="referenceId">','<select name="referenceId" required '+(entry?'disabled':'')+'>')+
    '<button type="button" class="secondary" id="more-payment-references" '+(entry||loaded>=options.total?'hidden':'')+'>Load more references</button>'+
    '<div class="form-grid">'+input('customerName','Customer name','','text','readonly')+input('destination','Destination','','text','readonly')+input('perKg','Per KG (INR)','','text','readonly')+input('weight','Weight (Kgs)','','text','readonly')+
    input('extraCharges','Extra Charges (INR)',defaults.extraCharges,'number','min="0" step="0.01" required')+'<label>Total Value (INR)<output name="totalValue" class="payment-total"></output></label></div><p id="payment-price-hint" role="status"></p>'+
    fields([['vendorName','Vendor name','text','maxlength="150"'],['vendorSubTotal','Sub total (INR)','number','required min="0" max="99999999" step="0.01"'],['vendorExtraCharges','Vendor Extra Charges (INR)','number','required min="0" max="99999999" step="0.01"']],defaults)+'<label>Total payment (INR)<output name="paymentAmount" class="payment-total"></output></label>'+
    '<label>Margin (INR)<output name="differenceAmount" class="payment-total" aria-live="polite"></output></label>'+
    fields([['bookingDate','Payment booking date','date','required'],['method','Payment method','text','required maxlength="50" '+(entry?'readonly':'')],['transactionReference','Transaction reference','text','maxlength="150" '+(entry?'readonly':'')]],defaults)+
    select('status','Status',{paid:'Paid',pending:'Pending',refunded:'Refunded'},entry?.status||'paid')+textarea('comment','Comment',entry?.comment||''),entry?'Save payment changes':'Record payment'));
  const f=el.querySelector('form'),hint=el.querySelector('#payment-price-hint');
  const difference=()=>{
    const total=selected?shipmentPricing(selected).totalValue:null;
    const sub=Number(f.elements.vendorSubTotal.value),vendorExtra=Number(f.elements.vendorExtraCharges.value),extra=Number(f.elements.extraCharges.value);
    const amount=Math.round(sub*100)+Math.round(vendorExtra*100);
    f.elements.paymentAmount.value=Number.isFinite(amount)?(amount/100).toFixed(2):'';
    f.elements.differenceAmount.value=total!==null&&f.elements.vendorSubTotal.value!==''&&Number.isFinite(amount+extra)?((Math.round(total*100)+Math.round(extra*100)-amount)/100).toFixed(2):'';
  };
  const show=()=>{
    const price=selected?shipmentPricing(selected):{perKg:null,totalValue:null};
    for(const key of ['customerName','destination','perKg','weight'])f.elements[key].value=selected?key==='customerName'?selected.name:key==='perKg'?price.perKg??'':selected[key]??'':'';
    f.elements.totalValue.value=price.totalValue===null?'':price.totalValue.toFixed(2);
    hint.textContent=selected&&price.totalValue===null?'Set Per KG and weight in Shipments before recording this payment.':'';difference();
  };
  show();for(const name of ['vendorSubTotal','vendorExtraCharges','extraCharges'])f.elements[name].addEventListener('input',difference);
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
  const el=modal('View payments','<p><strong>'+esc(record.reference)+'</strong> · '+esc(record.name)+'</p><dl class="record-fields"><div><dt>Destination</dt><dd>'+esc(record.destination)+'</dd></div><div><dt>Per KG</dt><dd>'+(price.perKg===null?'Not set':money(price.perKg))+'</dd></div><div><dt>Weight</dt><dd>'+esc(record.weight)+' Kgs</dd></div><div><dt>Total Value</dt><dd>'+(price.totalValue===null?'Not set':money(price.totalValue))+'</dd></div></dl>'+table(['Action','Date / vendor','Total payment','Extra charges','Margin','Status / comment'],data.payments.map(p=>[
    '<button class="secondary" data-edit-ledger="'+esc(p.id)+'">Edit</button>',esc(p.booking_date||String(p.paid_at||'').slice(0,10))+'<small>'+esc(p.method)+(p.vendor_name||p.royalt_vendors?.name?' · '+esc(p.vendor_name||p.royalt_vendors.name):'')+'</small>',money(p.amount),money(p.customer_extra_charges||0),p.manual_margin==null&&p.margin==null?'—':money(p.manual_margin??p.margin),esc(p.status)+'<small class="payment-comment">'+esc(p.comment)+'</small>'
  ]))+'<button id="add-reference-payment" class="primary">Record payment</button>');
  el.querySelector('#add-reference-payment').addEventListener('click',()=>paymentComposer(ctx,{record}).catch(ctx.error));
  el.querySelectorAll('[data-edit-ledger]').forEach(button=>button.addEventListener('click',()=>paymentComposer(ctx,{record,entry:data.payments.find(p=>p.id===button.dataset.editLedger)}).catch(ctx.error)));
}
