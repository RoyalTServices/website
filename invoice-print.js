import {gstStates} from './invoice-math.js';
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const amount=p=>(Number(p)/100).toLocaleString('en-IN',{minimumFractionDigits:2,maximumFractionDigits:2});
const small=['Zero','One','Two','Three','Four','Five','Six','Seven','Eight','Nine','Ten','Eleven','Twelve','Thirteen','Fourteen','Fifteen','Sixteen','Seventeen','Eighteen','Nineteen'],tens=['','','Twenty','Thirty','Forty','Fifty','Sixty','Seventy','Eighty','Ninety'];
function words(n){if(n<20)return small[n];if(n<100)return tens[Math.floor(n/10)]+(n%10?' '+small[n%10]:'');for(const [size,label]of [[10000000,'Crore'],[100000,'Lakh'],[1000,'Thousand'],[100,'Hundred']])if(n>=size)return words(Math.floor(n/size))+' '+label+(n%size?' '+words(n%size):'');}
export const amountInWords=p=>'Rupees '+words(Math.floor(p/100))+(p%100?' and '+words(p%100)+' Paise':'')+' Only';
export function invoiceHtml(record,{draft=false,paymentPhone=record.snapshot.seller.paymentPhone}={}){
  const d=record.snapshot,s=d.seller,b=d.buyer,t=d.totals,local=d.localTax,number=record.invoice_number||'PREVIEW — NOT ISSUED',issuedDate=record.issued_date||new Date().toLocaleDateString('en-CA',{timeZone:'Asia/Kolkata'});
  const address=v=>esc(v).replace(/\n/g,'<br>');
  const taxRows=local?`<tr><td>CGST</td><td>${amount(t.cgstPaise)}</td></tr><tr><td>${esc(local)}</td><td>${amount(t.stateTaxPaise)}</td></tr>`:`<tr><td>IGST</td><td>${amount(t.igstPaise)}</td></tr>`;
  const endorsement=d.treatment==='export_lut'?'SUPPLY MEANT FOR EXPORT UNDER BOND OR LETTER OF UNDERTAKING WITHOUT PAYMENT OF INTEGRATED TAX':d.treatment==='export_igst'?'SUPPLY MEANT FOR EXPORT ON PAYMENT OF INTEGRATED TAX':'';
  return `<!doctype html><html lang="en-IN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><title>${esc(number)} — Tax invoice</title><style>
  @page{size:A4;margin:10mm}
  *{box-sizing:border-box}
  body{margin:0;font:12px/1.32 Arial,sans-serif;color:#172f40;background:#fff}
  .invoice{max-width:190mm;margin:auto;padding:8px;overflow-wrap:anywhere}
  header{display:grid;grid-template-columns:1fr auto 1fr;gap:16px;border-bottom:2px solid #173b54;padding-bottom:9px}
  header img{align-self:center}
  h1,h2{font-size:17px;line-height:1.16;margin:2px 0 4px}
  p{margin:2px 0}
  small,.label,.copy-label{font-size:10px}
  .label,.copy-label{text-transform:uppercase;letter-spacing:.06em;color:#425d6f;font-weight:bold}
  .meta,.signature{text-align:right}
  .meta h2{font-size:20px}
  .parties,.after-lines,.bottom{display:grid;grid-template-columns:1fr 1fr;gap:24px;padding:10px 0;border-bottom:1px solid #b7c4cb}
  .parties h2{font-size:14px}
  .shipping{padding:7px 0;font-size:11px}
  .shipping span{display:inline-block;margin-right:14px}
  table{width:100%;border-collapse:collapse;font-size:10.5px}
  th,td{text-align:right;vertical-align:top;padding:6px 4px;border-bottom:1px solid #ccd5da;overflow-wrap:normal}
  th{background:#edf1f3;font-size:10px;vertical-align:middle}
  th:first-child,td:first-child,.items :is(th,td):nth-child(2){text-align:left}
  thead{display:table-header-group}
  tr,.after-lines,.bottom,.disclaimer,header,.parties{break-inside:avoid}
  .description{min-width:100px;overflow-wrap:anywhere}
  .totals{font-size:12px;align-self:start}
  .totals td{padding:4px 0}
  .totals td:last-child,.items td:nth-child(n+3){white-space:nowrap}
  .grand td{font-weight:bold;font-size:14px;border-top:2px solid #173b54;border-bottom:0}
  .words{font-weight:bold;margin-bottom:8px}
  .notes{margin:6px 0;white-space:pre-wrap}
  .signature{padding-top:28px}
  .signature p:first-child{border-top:1px solid #899eaa;display:inline-block;min-width:170px;padding-top:4px}
  .draft{padding:8px;background:#fff4d5;font-weight:bold;margin-bottom:10px;border:1px solid #c09834}
  .endorsement{font-weight:bold;font-size:11px;padding:6px 0}
  .muted{color:#526877;font-size:11px}
  .disclaimer{display:block;text-align:center;font-size:11px;padding:8px 0;text-transform:uppercase;font-weight:700}
  @media print{body{print-color-adjust:exact;-webkit-print-color-adjust:exact}.invoice{max-width:none;padding:0}}
  </style></head><body><main class="invoice">${draft?'<div class="draft">PREVIEW ONLY — no invoice number has been issued.</div>':''}<header><div style="min-width:0;overflow-wrap:anywhere"><p class="label">${esc(s.tradeName||s.businessName)}</p><h1>${esc(s.businessName)}</h1><p>${address(s.address)}${s.postalCode?'<br>PIN '+esc(s.postalCode):''}</p><p><strong>GSTIN:</strong> ${esc(s.gstin)}</p><p>${esc(gstStates[s.stateCode])} (${esc(s.stateCode)})</p>${s.phone?`<p>Phone: ${esc(s.phone)}</p>`:''}${s.email?`<p>${esc(s.email)}</p>`:''}</div><img src="/assets/royal-t-logo.jpeg" alt="Royal T Courier Services" width="138" height="92"><div class="meta"><p class="copy-label">ORIGINAL FOR RECIPIENT</p><h2>TAX INVOICE</h2><p><strong>${esc(number)}</strong></p><p>Date: ${esc(issuedDate)}</p>${record.financial_year?`<p>Financial year: ${esc(record.financial_year)}</p>`:''}<p>Currency: INR</p><p>Reverse charge: <strong>${d.reverseCharge?'Yes':'No'}</strong></p></div></header>
  ${endorsement?`<p class="endorsement">${endorsement}</p>${d.lutReference?`<p>LUT / bond reference: ${esc(d.lutReference)}</p>`:''}`:''}
  <div class="parties"><section><p class="label">Bill to</p><h2>${esc(b.name)}</h2><p>${address(b.address)}</p><p>${esc(gstStates[b.stateCode])} (${esc(b.stateCode)}) · ${esc(b.country)}</p><p>GSTIN: ${esc(b.gstin||'Unregistered')}</p></section><section><p class="label">Delivery address</p><p>${address(d.deliveryAddress)}</p><p><strong>Place of supply:</strong> ${esc(gstStates[d.placeOfSupply])} (${esc(d.placeOfSupply)})</p>${d.treatment!=='regular'?`<p>Destination country: ${esc(b.country)}</p>`:''}</section></div>
  <div class="shipping"><span><strong>Booking:</strong> ${esc(d.booking.reference)}</span><span><strong>Service:</strong> ${esc(d.booking.service)}</span>${d.booking.carrier?`<span><strong>Courier:</strong> ${esc(d.booking.carrier)}</span>`:''}${d.booking.trackingNumber?`<span><strong>AWB:</strong> ${esc(d.booking.trackingNumber)}</span>`:''}<p>Route: ${esc(d.booking.origin||'India')} → ${esc(d.booking.destination)}${d.booking.weight?' · Weight: '+esc(d.booking.weight)+' kg':''}${d.booking.packages?' · Packages: '+esc(d.booking.packages):''}</p></div>
  <table class="items"><thead><tr><th>Description</th><th>SAC</th><th>Qty</th><th>Unit rate<br>${d.priceMode==='inclusive'?'incl. GST':'excl. GST'}</th><th>Discount</th><th>Taxable</th><th>GST %</th>${local?'<th>CGST</th><th>'+esc(local)+'</th>':'<th>IGST</th>'}<th>Total</th></tr></thead><tbody>${d.items.map(i=>`<tr><td class="description">${esc(i.description)}</td><td>${esc(i.sac)}</td><td>${i.quantityMilli/1000}</td><td>${amount(i.ratePaise)}</td><td>${amount(i.discountPaise)}</td><td>${amount(i.taxablePaise)}</td><td>${i.gstBasisPoints/100}%${local?'<br><small>'+i.gstBasisPoints/200+'% each</small>':''}</td>${local?`<td>${amount(i.cgstPaise)}</td><td>${amount(i.stateTaxPaise)}</td>`:`<td>${amount(i.igstPaise)}</td>`}<td>${amount(i.totalPaise)}</td></tr>`).join('')}</tbody></table>
  <div class="after-lines"><section><p class="label">Amount in words</p><p class="words">${esc(amountInWords(t.totalPaise))}</p>${d.reverseCharge?'<p>GST is payable by the recipient under reverse charge and is not collected in the amount payable above.</p>':''}${s.bankName||s.bankAccount||s.ifsc||s.upi||paymentPhone?'<p class="label">Payment details</p>':''}${s.bankName?`<p>Bank: ${esc(s.bankName)}</p>`:''}${s.bankAccount?`<p>Account: ${esc(s.bankAccount)}</p>`:''}${s.ifsc?`<p>IFSC: ${esc(s.ifsc)}</p>`:''}${s.upi?`<p>UPI: ${esc(s.upi)}</p>`:''}${paymentPhone?`<p>PhonePe/GPay: ${esc(paymentPhone)}</p>`:''}</section><table class="totals"><tbody><tr><td>Taxable value</td><td>${amount(t.taxablePaise)}</td></tr>${taxRows}${d.reverseCharge?`<tr><td>Tax payable by recipient (not collected)</td><td>−${amount(t.taxPaise)}</td></tr>`:''}${t.roundOffPaise?`<tr><td>Rounding adjustment</td><td>${amount(t.roundOffPaise)}</td></tr>`:''}<tr class="grand"><td>Total payable (INR)</td><td>${amount(t.totalPaise)}</td></tr></tbody></table></div>
  <div class="bottom"><section>${d.notes?`<div class="notes"><strong>Invoice notes</strong><br>${address(d.notes)}</div>`:''}${s.terms?`<p class="notes">${address(s.terms)}</p>`:''}<p class="muted">Payment receipt is recorded separately.</p></section><section class="signature"><p>${esc(s.signatory||'Authorised signatory')}</p><p>For ${esc(s.businessName)}</p></section></div><strong class="disclaimer">RoyalT is not responsible for delivery delays, custom clearance and duties and taxes.</strong></main></body></html>`;
}
