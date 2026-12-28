import {shipmentPricing} from './accounting-math.js';
// Work in paise so amounts such as 0.10 + 0.20 stay exact.
export function paymentTotal(values) {
  const cents=(value,label,optional=false)=>{
    const text=String(value??'').trim();
    if(optional&&!text)return 0;
    if(!/^\d{1,8}(?:\.\d{1,2})?$/.test(text))throw Object.assign(Error(`Enter a valid ${label} with up to two decimal places.`),{status:400});
    const [whole,fraction='']=text.split('.');return Number(whole)*100+Number(fraction.padEnd(2,'0'));
  };
  const subTotal=cents(values.subTotal,'sub total'),extraCharges=cents(values.extraCharges,'extra charges',true),margin=cents(values.margin,'margin',true);
  const total=subTotal+extraCharges+margin;
  if(total<=0||total>9999999900)throw Object.assign(Error('Total must be greater than zero and no more than 99,999,999.00.'),{status:400});
  return {subTotal:subTotal/100,extraCharges:extraCharges/100,margin:margin/100,total:total/100};
}

// A shipment appears even before its first payment. Receipts remain separate.
export function shipmentPaymentRow(shipment,receipts=[]) {
  const ordered=[...receipts].sort((a,b)=>String(b.paid_at||b.created_at||'').localeCompare(String(a.paid_at||a.created_at||''))||String(b.id||'').localeCompare(String(a.id||'')));
  const latest=ordered[0];
  const netPaid=receipts.reduce((sum,p)=>sum+(p.status==='paid'?Math.round(Number(p.amount)*100):p.status==='refunded'?-Math.round(Number(p.amount)*100):0),0)/100;
  const pricing=shipmentPricing(shipment);
  return {
    ...latest,shipment_id:shipment.id,...pricing,
    manualMargin:latest?.manual_margin??latest?.margin??null,
    differenceAmount:latest?.calculated_margin?Number(latest.manual_margin):pricing.totalValue===null?null:(Math.round(pricing.totalValue*100)-Math.round(netPaid*100))/100,
    service:latest?.service??shipment.service,
    booking_date:latest?.booking_date??((shipment.created_at||shipment.createdAt)?new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Calcutta',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(shipment.created_at||shipment.createdAt)):''),
    origin:latest?.origin??shipment.origin,destination:latest?.destination??shipment.destination,weight:latest?.weight??shipment.weight,
    amount:latest?.amount??null,status:latest?.status??'not_recorded',
    payment_count:receipts.length,net_paid:netPaid,outstanding:Math.max(0,Math.round(Number(shipment.selling_price??shipment.sellingPrice??0)*100)-Math.round(netPaid*100))/100,
    royalt_shipments:{id:shipment.id,reference:shipment.reference,royalt_customers:shipment.royalt_customers??{name:shipment.name}}
  };
}
