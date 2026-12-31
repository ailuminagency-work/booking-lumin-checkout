import {expect,it} from 'vitest';
import {CAPABILITIES} from '@lumin/assistant/src/capabilities';
import {GUIDE} from '@lumin/assistant/src/areas/guide';
import {projectBookingDocumentPreview} from './booking-document-preview';

/** Sentences of the assistant about something that the server decides. */
it('says when a booking has a test receipt as the server decides it',()=>{
  const id=(n:number)=>'a3100000-0000-4000-8000-00000000000'+n,usd=(amount:number)=>({amount,currency:'USD'});
  const receipt=(state:string,deposit=0)=>projectBookingDocumentPreview({booking:{id:id(1),tenantId:id(2),paymentId:id(3),state,
    pricing:{lines:[{code:'base',label:'Kia Rio',amount:usd(9000),quantity:1}],subtotal:usd(9000),tax:usd(0),deposit:usd(deposit),total:usd(9000)}},
    payment:{id:id(3),bookingId:id(1),tenantId:id(2),provider:'staging_mock',state:'succeeded',amount:usd(9000+deposit)},hasRecordedRefunds:false}).status;
  expect([receipt('confirmed'),receipt('completed'),receipt('confirmed',20000),receipt('cancelled')]).toEqual(['available','available','unavailable','unavailable']);
  expect(GUIDE.payments_and_refunds.text).toContain('A booking has a test receipt under "Receipts and confirmations", unless it has a deposit or is cancelled.');
  expect(CAPABILITIES.documents.cannot.join(' ')).toContain('A booking has a test receipt, none with a deposit or once cancelled.');
  expect(CAPABILITIES.documents.cannot.join(' ')).toContain('If the booking offers a separate test invoice');
  expect(CAPABILITIES.documents.cannot.join(' ')).toContain('For simulated payments only. It never collects money or sends an invoice');
});
