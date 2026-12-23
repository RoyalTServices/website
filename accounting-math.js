const fail=message=>Object.assign(Error(message),{status:400});
export function decimalUnits(value,places,label,{signed=false,optional=false}={}) {
  const text=String(value??'').trim();if(optional&&!text)return null;
  const expression=new RegExp(`^${signed?'-?':''}\\d{1,8}(?:\\.\\d{1,${places}})?$`);
  if(!expression.test(text))throw fail(`Enter a valid ${label} with up to ${places} decimal places.`);
  const negative=text.startsWith('-'),[whole,fraction='']=text.replace('-','').split('.');
  const units=BigInt(whole)*10n**BigInt(places)+BigInt(fraction.padEnd(places,'0'));
  return negative?-units:units;
}
export function shipmentPricing(values) {
  const rate=decimalUnits(values.perKg??values.per_kg,2,'Per KG',{optional:true});
  if(rate===null)return {perKg:null,totalValue:null};
  const weight=decimalUnits(values.weight,3,'weight in kgs');
  if(weight<=0n||weight>99999000n)throw fail('Weight must be greater than zero and no more than 99,999 kgs.');
  const total=(rate*weight+500n)/1000n;
  if(rate>9999999900n||total>9999999900n)throw fail('Per KG and Total Value must not exceed 99,999,999.00.');
  return {perKg:Number(rate)/100,totalValue:Number(total)/100};
}
export const indiaDate=value=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Calcutta',year:'numeric',month:'2-digit',day:'2-digit'}).format(value?new Date(value):new Date());
export function accountingPayment(values,shipment) {
  const price=shipmentPricing(shipment);
  if(price.totalValue===null)throw fail('Set Per KG and weight in the shipment before recording a payment.');
  const amount=decimalUnits(values.paymentAmount,2,'payment amount');
  const margin=decimalUnits(values.manualMargin,2,'margin',{signed:true});
  if(amount<=0n||amount>9999999900n||margin>9999999900n||margin< -9999999900n)throw fail('Enter valid payment and margin amounts.');
  const paymentAmount=Number(amount)/100;
  return {accounting_mode:true,amount:paymentAmount,manual_margin:Number(margin)/100,shipment_total:price.totalValue,per_kg:price.perKg,weight:Number(shipment.weight),difference_amount:(Math.round(price.totalValue*100)-Number(amount))/100};
}
export function profitLossReport(shipments,payments,{from='',to='',page=0,q='',sort='date_desc'}={}) {
  const records=new Map(shipments.map(r=>[r.id,r])),groups=new Map();
  for(const payment of payments){
    const shipment=records.get(payment.shipment_id),margin=payment.manual_margin??payment.margin;
    if(!shipment||margin===null||margin===undefined)continue;
    const date=payment.booking_date||indiaDate(payment.paid_at||payment.created_at);
    if(from&&date<from||to&&date>to)continue;
    const cents=Number(decimalUnits(margin,2,'saved margin',{signed:true}));
    let group=groups.get(shipment.id);
    if(!group){group={shipmentId:shipment.id,reference:shipment.reference,name:shipment.name||shipment.royalt_customers?.name||'',date,details:[shipment.origin,shipment.destination,shipment.service].filter(Boolean).join(' '),marginCents:0,costCents:0,entryCount:0};groups.set(shipment.id,group);}
    group.costCents+=Number(decimalUnits(payment.amount??0,2,'saved payment amount'));group.marginCents+=cents;group.entryCount++;if(date>group.date)group.date=date;
  }
  const query=String(q).trim().slice(0,200).toLowerCase();
  const all=[...groups.values()].filter(r=>[r.reference,r.name,r.details,r.date,r.costCents/100,r.marginCents/100,r.entryCount].join(' ').toLowerCase().includes(query)).sort((a,b)=>{
    const difference={margin_desc:b.marginCents-a.marginCents,margin_asc:a.marginCents-b.marginCents,cost_desc:b.costCents-a.costCents,cost_asc:a.costCents-b.costCents,date_asc:a.date.localeCompare(b.date)}[sort]??b.date.localeCompare(a.date);
    return difference||b.date.localeCompare(a.date)||a.reference.localeCompare(b.reference);
  });
  const summary={cost:0,margin:0,profit:0,loss:0};for(const row of all){summary.cost+=row.costCents;summary.margin+=row.marginCents;summary.profit+=Math.max(0,row.marginCents);summary.loss+=Math.max(0,-row.marginCents);}
  for(const key of Object.keys(summary))summary[key]/=100;
  return {rows:all.slice(page*50,page*50+50).map(({marginCents,costCents,details,...row})=>({...row,cost:costCents/100,margin:marginCents/100})),total:all.length,summary};
}
