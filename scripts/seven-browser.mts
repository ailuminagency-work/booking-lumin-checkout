import assert from 'node:assert/strict';
import {join} from 'node:path';
import {createOwnerCalendarApi} from '../apps/api/src/owner-calendar';
import {createOwnerOperationsApi} from '../apps/api/src/owner-operations';
import {openCustomer} from './wave7-browser-host.mts';
import {reconcile} from './wave7-reconciliation.mts';

// Complement Wave 7's detailing, vehicle and tour stories. The approved embed
// runs against the same signed installation and HTTP API through every reload.
export async function exerciseRemainingProfiles(pool,fixture,sites,date){
  assert.equal(new Set(sites.map(site=>site.owner.tenant)).size,4);
  const {proof,report}=fixture;
  for(const [index,site] of sites.entries()){
    const {actor,tenant,locationId}=site.owner;
    const id=site.key,rental=!!site.service.rental;
    const test=await openCustomer(fixture,site,id);
    const {page,runtime,inspect,data}=test;
    const field=name=>page.getByLabel(name,{exact:true});
    const button=name=>page.getByRole('button',{name,exact:true});
    try{
      await page.goto(site.source);
      await runtime.waitFor();
      const {website,minimumAge}=data('status','CONFIGURE');
      assert.equal(website.contract.businessType,site.businessType);
      assert.equal(website.contract.serviceId,site.service.id);
      assert.equal(minimumAge,null);
      await inspect('configure');
      for(const name of ['Vehicle type','Guest count','Driver age',...(rental?['Property type','Load size']:['Category','Pickup location'])])
        assert.equal(await field(name).count(),0);
      await page.locator('[data-field=date] input').fill(date);
      if(rental){
        assert.equal(await field('Pickup location').inputValue(),locationId);
        assert.equal(await field('Category').inputValue(),site.service.categoryId);
        if(site.service.rental.periodMinutes===60)await field('Rental periods').fill('2');
        else await field('Return date').fill(new Date(Date.parse(date)+2*86400000).toISOString().slice(0,10));
      }else{
        const home=site.businessType==='HOUSEKEEPING';
        assert.equal(await field(home?'Load size':'Property type').count(),0);
        await field(home?'Property type':'Load size').selectOption('large');
      }
      await field(site.service.addons[0].name).check();
      await button('Check availability').click();
      await page.getByTestId('booking-option').first().click();
      await page.getByTestId('quote-due').waitFor();
      const {quote}=data('quote','QUOTED'),total=rental?25300:16300,deposit=rental?2000:0;
      assert.deepEqual([quote.total,quote.deposit,quote.due],[total,deposit,total+deposit]);
      assert.ok(quote.option.resourceId);
      const check=()=>createOwnerCalendarApi(pool).check(actor,tenant,{serviceId:site.service.id,
        resourceId:quote.option.resourceId,start:quote.option.start,quantity:1,periods:rental?2:1});
      assert.equal((await check()).options.length,1);
      await button('Hold selection').click();
      const contact={name:'Synthetic Visitor',email:id+'@example.test',phone:'+1202555011'+index};
      await field('Full name').fill(contact.name);
      assert.equal(await field('Driver age').count(),0);
      if(rental)await field('Driver or renter name').fill(contact.name);
      else await field('Service address').fill('15 Main St, Palm Beach');
      await field('Email address').fill(contact.email);
      await field('Phone number').fill(contact.phone);
      await button('Review booking').click();
      await button('Pay with test provider').waitFor();
      await page.reload();
      await button('Pay with test provider').waitFor();
      assert.deepEqual(data('status','REVIEW').quote,quote);
      await inspect('review');
      await button('Pay with test provider').click();
      const reference=page.getByTestId('booking-reference');
      await reference.waitFor();
      const paid=data('pay','CONFIRMED');
      await page.reload();
      assert.equal(await reference.innerText(),paid.reference);
      const confirmed=data('status','CONFIRMED');
      assert.deepEqual(confirmed.quote,quote);
      assert.equal(confirmed.paymentId,paid.paymentId);
      await inspect('confirmed');
      await page.setViewportSize({width:5120,height:1440});
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=5120));
      await page.screenshot({path:join(report,id+'-5120.png')});
      const receipt=await reconcile(pool,{site,id,contact,quantity:1,bufferMinutes:rental?60:0,
        total,deposit,addonId:'extra'},confirmed);
      const {bookings}=await createOwnerOperationsApi(pool).read(actor,tenant);
      assert.equal(bookings.length,1);
      assert.equal(bookings[0].id,receipt.bookingId);
      assert.deepEqual((await check()).options,[]);
      proof.receipts.push(receipt);
      proof.checks.push({id,actions:test.verify(),wide:'5120x1440'});
      console.log('PASS',id,'published embed, review and confirmation reload, one simulated payment',
        quote.due,'minor units, SQL reconciliation and owner capacity');
    }catch(error){await test.incident();throw error;}
    finally{await test.close();}
  }
}
