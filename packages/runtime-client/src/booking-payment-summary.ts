import {Money} from '@lumin/contracts';

type PaymentSummaryScope=Readonly<{tenantId:string;bookingId:string}>;
type PaymentSummaryLine=Readonly<{label:string;amount:Readonly<Money>;quantity:number}>;
export type BookingPaymentSummary=PaymentSummaryScope&(
 Readonly<{status:'unavailable'}>
 |Readonly<{
  status:'available';
  pricing:Readonly<{lines:readonly PaymentSummaryLine[];subtotal:Readonly<Money>;tax:Readonly<Money>;total:Readonly<Money>}>;
  payment:Readonly<{state:'succeeded';amount:Readonly<Money>;simulated:boolean}>;
 }>
);

export class BookingPaymentSummaryError extends Error {
 constructor(readonly code:'INVALID_REQUEST'|'UNAUTHENTICATED'|'FORBIDDEN'|'NOT_AVAILABLE'|'UNSUPPORTED_CONFIG'|'STALE_CONTEXT'|'ABORTED'|'UNVERIFIED'){
  super('The saved payment summary could not be loaded.');
 }
}

const strictMoney=Money.strict();
const exact=(value:unknown,keys:string[]):value is Record<string,unknown>=>
 !!value&&typeof value==='object'&&!Array.isArray(value)&&Object.keys(value).length===keys.length&&keys.every(key=>Object.hasOwn(value,key));

export function parseBookingPaymentSummary(value:unknown,tenantId:string,bookingId:string):BookingPaymentSummary|undefined{
 if(exact(value,['tenantId','bookingId','status'])&&value.tenantId===tenantId&&value.bookingId===bookingId&&value.status==='unavailable'){
  return {tenantId,bookingId,status:'unavailable'};
 }
 if(!exact(value,['tenantId','bookingId','status','pricing','payment'])||value.tenantId!==tenantId||value.bookingId!==bookingId||value.status!=='available')return;
 const {pricing,payment}=value;
 if(!exact(pricing,['lines','subtotal','tax','total'])||!Array.isArray(pricing.lines)||pricing.lines.length<1||pricing.lines.length>100)return;
 if(!exact(payment,['state','amount','simulated'])||payment.state!=='succeeded'||typeof payment.simulated!=='boolean')return;

 const subtotal=strictMoney.safeParse(pricing.subtotal);
 const tax=strictMoney.safeParse(pricing.tax);
 const total=strictMoney.safeParse(pricing.total);
 const paid=strictMoney.safeParse(payment.amount);
 if(!subtotal.success||!tax.success||!total.success||!paid.success)return;
 const currency=total.data.currency;
 if([subtotal.data,tax.data,paid.data].some(money=>money.currency!==currency)||subtotal.data.amount<0||tax.data.amount<0||
    total.data.amount<=0||paid.data.amount!==total.data.amount)return;

 const lines:PaymentSummaryLine[]=[];
 const limit=BigInt(Number.MAX_SAFE_INTEGER);
 let lineTotal=0n;
 for(const line of pricing.lines){
  if(!exact(line,['label','amount','quantity'])||typeof line.label!=='string'||!line.label.trim()||line.label.length>200||/[\u0000-\u001f\u007f-\u009f]/.test(line.label))return;
  if(typeof line.quantity!=='number'||!Number.isSafeInteger(line.quantity)||line.quantity<1)return;
  const amount=strictMoney.safeParse(line.amount);
  if(!amount.success||amount.data.currency!==currency)return;
  const contribution=BigInt(amount.data.amount)*BigInt(line.quantity);
  lineTotal+=contribution;
  if(contribution>limit||contribution<-limit||lineTotal>limit||lineTotal<-limit)return;
  lines.push({label:line.label,amount:amount.data,quantity:line.quantity});
 }
 if(lineTotal!==BigInt(subtotal.data.amount)||lineTotal+BigInt(tax.data.amount)!==BigInt(total.data.amount))return;

 return {
  tenantId,bookingId,status:'available',
  pricing:{lines,subtotal:subtotal.data,tax:tax.data,total:total.data},
  payment:{state:'succeeded',amount:paid.data,simulated:payment.simulated},
 };
}
