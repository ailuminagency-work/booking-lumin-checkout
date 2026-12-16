import assert from 'node:assert/strict';
import {openCustomer} from './wave7-browser-host.mts';
import {reconcile,reconcileTotals} from './wave7-reconciliation.mts';
import {checkGuestReadback} from './wave8-guest-readback.mts';

const custom='custom_000000000001';
const address='123 Main St, Palm Beach';
const amount=cents=>'USD '+(cents/100).toFixed(2);
const plain=s=>s.replace(/\s+/gu,' ').trim();

export async function exerciseCustomers(fixture){
  const {proof,sites,days,pool,persist}=fixture;
  const check=message=>{proof.checks.push(message);console.log('PASS',message);};
  // These independent expected totals come from the fixture rate sheet, in cents.
  const stories=[
    {id:'mobile',site:sites.detail,addon:'Paint Protection',addonId:'paint',date:days.detail,
      total:26250,minutes:90,bufferMinutes:0,quantity:1,resource:'North bay',drop:'pay'},
    {id:'shop',site:sites.detail,addon:'Paint Protection',addonId:'paint',date:days.shop,
      total:23750,minutes:90,bufferMinutes:0,quantity:1,resource:'North bay',block:'hold'},
    {id:'rental',site:sites.fleet,addon:'Child seat',addonId:'seat',date:days.depart,
      total:31000,minutes:4320,bufferMinutes:90,quantity:1,resource:'Island SUV',drop:'pay'},
    {id:'charter',site:sites.island,addon:'Private lunch',addonId:'lunch',date:days.depart,
      total:96000,minutes:120,bufferMinutes:30,quantity:1,resource:'Sea Glass',guests:6,drop:'hold'},
    {id:'shared',site:sites.shared,addon:'Snorkeling',addonId:'snorkel',date:days.depart,
      total:50500,minutes:120,bufferMinutes:0,quantity:6,resource:'Sunset cruiser',guests:6,drop:'customer'},
  ];
  for(const [index,story] of stories.entries()){
    const {id,site,total}=story;
    const contact={name:'Test '+id,email:'traveler-'+id+'@example.test',phone:'+1202555010'+index};
    const expectedCustomer={...contact,...(id==='rental'?{driver:'Test Driver'}:{}),
      ...(id==='shop'?{}:{[custom]:id==='mobile'?'Visitor space 2':'Passenger '+id})};
    const test=await openCustomer(fixture,site,id);
    const {page,keyboard,inspect,data,runtime,messages,interrupt}=test;
    const field=name=>page.getByLabel(name,{exact:true});
    const button=name=>page.getByRole('button',{name,exact:true});
    const focusAction=name=>keyboard(button(name));
    const stage=async (phase,action)=>{
      await page.locator('[data-testid=customer-runtime][data-phase='+phase+']').waitFor();
      const result=data(action,phase);
      if(result.quote){
        assert.equal(result.quote.total,total);
        assert.equal(result.quote.due,total);
        assert.equal(result.quote.currency,'USD');
        for(const label of ['quote-total','quote-due'])
          assert.equal(plain(await page.getByTestId(label).innerText()),amount(total));
      }
      return result;
    };
    const recovery=async (action,phase)=>{
      const alert=page.locator('[role=alert][data-issue]');
      await alert.waitFor();
      const actual=await alert.getAttribute('data-issue');
      assert.equal(actual,action==='pay'?'PAYMENT_UNKNOWN':'TEMPORARY_FAILURE');
      assert.equal(await button('Pay with test provider').count(),0);
      assert.equal(await page.getByTestId('booking-reference').count(),0);
      assert.equal(messages.at(-1).action,action);
      assert.equal(messages.at(-1)[story.drop===action?'dropped':'blocked'],true);
      if(action==='pay'){
        await reconcile(pool,{...story,contact},data('pay','CONFIRMED'));
        await inspect('lost-payment-reply');
      }
      const offset=messages.length;
      if(id==='rental')await page.reload();
      else await focusAction('Check status');
      await alert.waitFor({state:'detached'});
      const recovered=await stage(phase,'status');
      assert.deepEqual(messages.slice(offset).map(m=>m.action),['status']);
      check(id+' '+action+' '+(story.block?'blocked before send':'response lost after write')+
        ' recovered through '+(id==='rental'?'page reload':'Check status'));
      return recovered;
    };
    try{
      await page.goto(site.source);
      if(id==='charter'){
        await page.getByRole('heading',{name:'Test booking unavailable'}).waitFor();
        assert.equal(messages.length,0);
        assert.equal(await page.getByTestId('customer-runtime').count(),0);
        await focusAction('Try again');
      }
      await stage('CONFIGURE','status');
      if(id==='charter'){
        assert.deepEqual(messages.map(m=>m.action),['status']);
        check('Framer test checkout module failure made no booking request. Keyboard retry loaded the original site once.');
      }
      if(id==='shared'||id==='charter'){
        const component=page.getByRole('region',{name:'Test booking'});
        assert.equal(await component.locator('lumin-journey-booking').getAttribute('site-id'),site.siteId);
        assert.equal(await page.locator('lumin-journey-preview').count(),0);
        check(id+' loaded the Framer component with the selected test booking installation.');
      }
      if(id==='shared'){
        await runtime.getByRole('button',{name:'Next week'}).first().waitFor();
        assert.match(await runtime.innerText(),/Plan your sunset departure/);
        assert.equal(await field('Party size').count(),1);
        assert.match(await runtime.innerText(),/Find sailings/);
      }
      await inspect('configure');
      assert.equal(await page.getByTestId('booking-option').count(),0);
      const submit=()=>focusAction(id==='shared'?'Find sailings':'Check availability');
      const date=page.locator('[data-field=date] input');
      if(site.key==='detailing'){
        await field('Vehicle type').selectOption('suv');
        await field('Service location').selectOption('mobile');
        await field('Service address').fill('123 Main St, Other Town');
        if(id==='shop'){
          await field('Service location').selectOption('shop');
          assert.equal(await field('Service address').count(),0);
        }
      }
      if(id==='rental'){
        assert.equal(await field('Pickup location').inputValue(),site.owner.locationId);
        assert.equal(await field('Category').inputValue(),site.service.categoryId);
        await field('Return date').fill(days.arrive);
      }
      if(story.guests)await field(id==='shared'?'Party size':'Guest count').fill(String(story.guests));
      await field(story.addon).check();
      await date.fill(story.date);
      if(id==='mobile'){
        await submit();
        await page.locator('[data-issue=ELIGIBILITY_FAILED]').waitFor();
        assert.equal(messages.at(-1).error,'ELIGIBILITY_FAILED');
        assert.equal(await page.getByTestId('booking-option').count(),0);
        await field('Service address').fill(address);
        check('Detailing denied unsupported service area and retained editable inputs');
      }
      await submit();
      const options=page.getByTestId('booking-option');
      await options.first().waitFor();
      const offered=data('availability','CONFIGURE').options;
      assert.equal(await options.count(),offered.length);
      const format=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Aruba',hourCycle:'h23',hour:'2-digit',minute:'2-digit'});
      const time=id==='shared'?'17:00':'09:00';
      const indexOfOption=offered.findIndex(o=>format.format(new Date(o.start))===time);
      assert.ok(indexOfOption>=0,'Expected '+time+' Aruba departure');
      const selected=offered[indexOfOption],choice=options.nth(indexOfOption);
      assert.equal(selected.resourceName,story.resource);
      assert.equal(Date.parse(selected.end)-Date.parse(selected.start),story.minutes*60_000);
      assert.equal(new Intl.DateTimeFormat('en-CA',{timeZone:'America/Aruba'}).format(new Date(selected.start)),story.date);
      const caption=plain(await choice.innerText());
      assert.ok(caption.includes(story.resource)&&caption.includes(id==='shared'?'5:00 PM':'9:00 AM'));
      if(id==='shared'){
        assert.equal(selected.remaining,20);
        assert.match(caption,/20 seats remaining/);
      }
      if(id==='shared')assert.match(await runtime.innerText(),/Choose a sailing time/);
      if(id==='rental')assert.match(await runtime.innerText(),/Select your rental vehicle/);
      await inspect('options');
      await keyboard(choice);
      const quoted=await stage('QUOTED','quote');
      assert.deepEqual(quoted.quote.option,selected);
      assert.deepEqual(quoted.answers.addons,[story.addonId]);
      if(story.guests)assert.equal(quoted.answers.guests,story.guests);
      if(site.key==='detailing'){
        assert.equal(quoted.answers.vehicle,'suv');
        assert.equal(quoted.answers.location,id);
        assert.equal(quoted.answers.mobile_address,id==='mobile'?address:undefined);
      }
      if(id==='shared'){
        assert.match(await runtime.innerText(),/Review the tour price/);
        assert.match(await runtime.innerText(),/Reserve your places/);
      }
      await inspect('quoted');
      interrupt({before:story.block,after:story.drop});
      await focusAction(id==='shared'?'Reserve your places':'Hold selection');
      if(story.block){
        const unchanged=await recovery('hold','QUOTED');
        assert.equal(unchanged.quote.id,quoted.quote.id);
        assert.equal((await pool.query('select booking_id from public.website_booking_sessions where quote_id=$1',
          [quoted.quote.id])).rows[0].booking_id,null);
        await focusAction('Hold selection');
      }
      const held=story.drop==='hold'?await recovery('hold','HELD'):await stage('HELD','hold');
      assert.deepEqual(held.quote,quoted.quote);
      await reconcile(pool,{...story,contact},held);
      await page.reload();
      assert.deepEqual((await stage('HELD','status')).hold,held.hold);
      assert.equal(await page.getByTestId('hold-expiry').getAttribute('datetime'),held.hold.expiresAt);
      await inspect('held');
      if(id==='rental')await field('Driver or renter name').fill(expectedCustomer.driver);
      await field('Full name').fill(contact.name);
      await field('Email address').fill(contact.email);
      await field('Phone number').fill(contact.phone);
      if(id==='shop')assert.equal(await field(site.question).count(),0);
      else await field(site.question).fill(expectedCustomer[custom]);
      if(id==='mobile'){
        await field('Phone number').fill('not a number');
        await focusAction('Review booking');
        await page.locator('[data-issue=INVALID_CUSTOMER]').waitFor();
        assert.equal(messages.at(-1).error,'INVALID_CUSTOMER');
        assert.equal(await button('Pay with test provider').count(),0);
        assert.equal(await field('Full name').inputValue(),contact.name);
        await field('Phone number').fill(contact.phone);
        check('Invalid phone blocked before payment and customer corrected the field in place');
      }
      await focusAction(id==='shared'?'Check your passenger details':'Review booking');
      const review=story.drop==='customer'?await recovery('customer','REVIEW'):await stage('REVIEW','customer');
      assert.deepEqual(review.customer,expectedCustomer);
      assert.deepEqual(review.quote,held.quote);
      await page.reload();
      const restored=await stage('REVIEW','status');
      assert.deepEqual(restored.customer,review.customer);
      assert.deepEqual(restored.hold,held.hold);
      const summary=plain(await runtime.innerText());
      for(const part of [site.service.name,story.resource,story.addon,...Object.values(expectedCustomer)])
        assert.ok(summary.includes(part),'Review must contain '+part);
      if(id==='shared'){
        assert.match(summary,/Check your passenger details/);
        assert.match(summary,/Tour payment/);
        assert.match(summary,/This test payment cannot charge a card/);
        assert.doesNotMatch(summary,/Your tour is reserved/);
      }
      await inspect('review');
      const asynchronous=id==='shop'||id==='shared';
      if(asynchronous)fixture.provider.defer(review.quote.id);
      if(id==='rental')await test.payInBothTabs(review);
      else await focusAction('Pay with test provider');
      let receipt;
      if(asynchronous){
        const inFlight=await stage('PROCESSING','pay');
        const earlyReference=messages.at(-1).earlyReference;
        assert.equal(inFlight.reference,null);
        assert.equal(await button('Pay with test provider').count(),0);
        assert.equal(await page.getByTestId('booking-reference').count(),0);
        if(id==='shared')assert.doesNotMatch(await runtime.innerText(),/Your tour is reserved/);
        await inspect('processing');
        let reference;
        if(id==='shop'){
          await page.reload();
          const pending=await stage('PROCESSING','status');
          assert.deepEqual(pending.hold,review.hold);
          assert.deepEqual(pending.quote,review.quote);
          assert.equal(await button('Pay with test provider').count(),0);
          assert.equal(await page.getByTestId('booking-reference').count(),0);
          reference=await fixture.provider.finish(review.quote.id,true);
        }else{
          assert.ok(earlyReference);
          reference=earlyReference;
        }
        await focusAction('Check status');
        receipt=await stage('CONFIRMED','status');
        assert.equal(receipt.reference,reference);
        check(id==='shop'?'Reload while processing retained the same hold. Failed provider observation, redelivery and duplicate delivery produced one receipt before customer status read.':
          'Two provider deliveries preceded the browser payment response. A delayed processing reply recovered the same reservation.');
      }else receipt=story.drop==='pay'?await recovery('pay','CONFIRMED'):await stage('CONFIRMED','pay');
      assert.deepEqual(receipt.quote,quoted.quote);
      assert.deepEqual(receipt.customer,expectedCustomer);
      await page.reload();
      const fresh=await stage('CONFIRMED','status');
      assert.deepEqual({...fresh,now:receipt.now},receipt);
      assert.equal(await page.getByTestId('booking-reference').innerText(),receipt.reference);
      assert.equal(await page.getByTestId('payment-id').innerText(),receipt.paymentId);
      assert.equal(await button('Pay with test provider').count(),0);
      if(id==='shared'){
        assert.match(await runtime.innerText(),/Your tour is reserved/);
        assert.match(await runtime.innerText(),/Booking confirmed/);
        check('Published step labels persist from configuration through receipt without replacing provider warnings or implying early confirmation');
      }
      await inspect('confirmed');
      const ledger=await reconcile(pool,{...story,contact},fresh);
      const duplicate=id==='rental'?await test.checkDuplicate(fresh):undefined;
      if(duplicate)check('Two rental tabs submitted simultaneously with separate action keys. Both recovered the same receipt after one payment response was lost.');
      proof.receipts.push({...ledger,requests:test.verify(),duplicate});
      check(id+' configured, quoted, held, reviewed and confirmed. Reload and database matched.');
      if(id==='shared'){
        await checkGuestReadback({test,pool,site,bookingId:ledger.bookingId,date:days.arrive,fresh,stage});
        assert.doesNotMatch(await runtime.innerText(),/Your tour is reserved/);
        check('Owner moved then cancelled the departure. The returning guest saw the current schedule, then cancellation with the original paid quote.');
      }
      await persist();
    }catch(error){
      await test.incident();
      throw error;
    }finally{await test.close();}
  }
  proof.counts=await reconcileTotals(pool,sites);
  check('All five transactions reconciled. Each created one booking, one payment, one customer and one confirmation event.');
}
