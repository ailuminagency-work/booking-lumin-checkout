// The whole life of one booking for scripts/assistant-acceptance.mts: from the words of the owner to the booking form on a website, a customer who pays
// with the test provider, and the books afterwards. Built Portal, built customer app, real functions, disposable database. The website is made up: the
// browser gets it from this file. No request leaves this machine and no money moves.
import assert from 'node:assert/strict';
import {CHECKOUT_ORIGIN} from '../apps/api/src/owner-areas';
import {call,say,serveCheckout} from './assistant-harness.mts';
import {daily,type Tools} from './assistant-scenarios.mts';
import {reconcile} from './wave7-reconciliation.mts';

const SITE='https://island-days.example.test',contact={name:'Maria Lopez',email:'maria.lopez@guest.example',phone:'+13055550142'};
/** The next day of this sort that is at least a week away, where the business is. */
function ahead(weekday:number){
  const day=(offset:number)=>new Date(Date.now()-4*3600000+offset*86400000).toISOString().slice(0,10);
  return day([7,8,9,10,11,12,13].find(offset=>new Date(day(offset)+'T12:00:00Z').getUTCDay()===weekday)!);
}
const shown=(date:string,days=0)=>new Date(Date.parse(date+'T12:00:00Z')+days*86400000).toLocaleDateString('en-US',{month:'short',day:'numeric',year:'numeric',timeZone:'UTC'});

/** Scenario H. */
export const lifecycle=({work,built,pass,open,openPanel,answered,ask,carryOut}:Tools)=>async()=>{
  const checkout=await serveCheckout(built,SITE);
  try{
    const owner=await work.signUp('TOURS_EXPERIENCES','Island Days'),page=await open(owner);
    await carryOut(page,owner,'Three days on the islands with our Explorer for 16 guests, every Friday at 8, 450 dollars a guest, a snorkel set for 20 more. Everybody who books gets an email, and can answer to hello@island-days.example or call +1 305 555 0100.',[
      ['propose_business_details',{email:'hello@island-days.example',phone:'+1 305 555 0100'}],['propose_location',{name:'Island dock',address:'3 Palm Quay',type:'departure'},'dock'],
      ['propose_new_units',{units:[{name:'Explorer',type:'boat',shared:true,capacity:16,location_id:'ref:dock'}]},'boat'],
      ['propose_new_services',{services:[{name:'Three island days',kind:'shared_tour',price:'450',duration_minutes:4320,guest_limit:16,unit_id:'ref:boat',location_id:'ref:dock',extras:[{name:'Snorkel set',price:'20'}]}]},'trip'],
      ['propose_hours',{for:'business',days:daily('00:00-24:00'),service_ids:['ref:trip'],departures:['08:00'],departure_days:['friday'],notice:'2 hours',book_ahead_days:60}],
      ['propose_booking_form',{service_ids:['ref:trip'],publish:true}],['propose_automatic_messages',{confirmation_email:'on'}]]);
    const {services:[trip]}=await work.areas.inventory!.read(owner.actor,owner.tenant),form=()=>work.areas.journey!.read(owner.actor,owner.tenant,trip!.id);
    assert.deepEqual([trip!.name,trip!.price,trip!.durationMinutes,trip!.capacity,trip!.addons],['Three island days',45000,4320,16,[{id:'snorkel_set',name:'Snorkel set',price:2000}]]);

    // The owner arranges the form by words, publishes it, and sees it in Booking Form.
    await page.goto(built.portal+'/booking-journey?view=arrange&service='+trip!.id);
    await page.getByLabel('Describe your booking journey').fill('Everything on one card');
    await page.getByRole('button',{name:'Suggest arrangements'}).click();
    await page.locator('.ja-options article strong',{hasText:/^1 screen/}).waitFor();
    await page.getByRole('button',{name:'Use selected arrangement'}).click();
    await page.getByRole('button',{name:'Save draft'}).click();
    await page.getByText('Draft saved and verified.').waitFor();
    await page.getByRole('button',{name:'Publish',exact:true}).click();
    await page.getByRole('dialog',{name:'Publish this form?'}).getByRole('button',{name:'Confirm publication'}).click();
    await page.getByText('Journey published and verified.').waitFor();
    const {versions,activeVersionId}=await form();
    assert.deepEqual([versions.length,(await form()).draft.arrangement],[2,{layout:'single'}]);
    await page.locator('.jc-offering').getByRole('link',{name:'Booking Form',exact:true}).click();
    await page.waitForURL('**/embed?service='+trip!.id+'**');
    await page.locator('.vs-stage').getByText('Three island days').first().waitFor();

    // The assistant connects the website, and its card leads to the code.
    const root=await openPanel(page);
    work.script.push({content:[call('call_site','propose_website',{service_ids:[trip!.id],address:SITE})]},say('The website waits for you.'));
    await ask(root,'Put the form on my website '+SITE,'act',owner);
    await root.getByText('The website waits for you.').waitFor();
    await root.getByRole('button',{name:'Approve',exact:true}).click();
    await root.locator('.assistant-proposal[data-state=applied]').last().getByRole('link',{name:/^Open Website & installation/}).click();
    await page.waitForURL('**/booking-journey?service='+trip!.id+'&view=website');
    await page.keyboard.press('Escape');
    const area=page.getByRole('region',{name:'Website adaptation'}),code=(name:string)=>area.getByRole('textbox',{name,exact:true}),refresh=()=>area.getByRole('button',{name:'Refresh status'}).click();
    await area.getByText('Preview health · UNKNOWN').waitFor();
    pass('Words become a trip with departures, a form on one card, its publication and a connected website, and the card leads to the code for it');

    // The website of the business, with whatever the owner has pasted there. The customer is in another time zone.
    let pasted=await code('Installation code').inputValue();
    const visitor=await page.context().browser().newContext({viewport:{width:390,height:844},locale:'en-US',timezoneId:'America/Los_Angeles',serviceWorkers:'block',ignoreHTTPSErrors:true}),wrong:string[]=[],states:any[]=[];
    await visitor.route('**/*',async(route:any)=>{
      const request=route.request(),url=new URL(request.url());
      if(url.origin===SITE)return route.fulfill({contentType:'text/html; charset=utf-8',body:'<!doctype html><html lang="en"><meta name="viewport" content="width=device-width"><title>Island Days</title><link rel="icon" href="data:,"><body><h1>Island Days</h1><main>'+pasted+'</main></body></html>'});
      const local=url.origin===CHECKOUT_ORIGIN&&url.pathname==='/journey-embed.js'?checkout.origin:url.origin===built.api?built.api:null;
      if(!local){wrong.push(request.url());return route.abort();}
      // The real answers, forwarded: a public website may not reach an address of this machine by itself. Only this website may read them.
      const response=await route.fetch({url:local+url.pathname});
      if(response.headers()['access-control-allow-origin']!==SITE)wrong.push('not for this website: '+url.pathname);
      if(url.pathname==='/api/website-booking'&&request.method()==='POST')states.push((await response.json()).data);
      return route.fulfill({response});
    });
    const site=await visitor.newPage(),field=(name:string)=>site.getByLabel(name,{exact:true}),press=(name:string)=>site.getByRole('button',{name,exact:true}).click();
    site.setDefaultTimeout(12000);
    site.on('pageerror',(error:Error)=>wrong.push(error.message));
    site.on('console',(message:any)=>{if(message.type()==='error')wrong.push(message.text());});
    await site.goto(SITE);
    await site.getByText('Three island days').first().waitFor();
    await refresh();
    await area.getByText('Preview health · HEALTHY').waitFor();
    assert.equal(await code('Test booking installation code').count(),0,'no code for bookings before support has allowed this website');
    const {rows:[{id:siteId}]}=await work.pool.query('select id from public.website_installations where tenant_id=$1 and service_id=$2 and active',[owner.tenant,trip!.id]);
    work.siteIds.push(siteId);
    await refresh();
    pasted=await code('Test booking installation code').inputValue();
    pass('The preview loads on the website and the Portal sees it. The code for test bookings appears only after this website is allowed');

    await site.goto(SITE);
    const runtime=site.locator('[data-testid=customer-runtime]'),stage=(phase:string)=>runtime.and(site.locator('[data-phase='+phase+']')).waitFor(),friday=ahead(5);
    await stage('CONFIGURE');
    await field('Guest count').fill('4');await field('Snorkel set').check();
    await site.locator('[data-field=date] input').fill(ahead(3));
    await press('Check availability');
    await site.getByText('Nothing is available for this selection.',{exact:false}).waitFor();
    await site.locator('[data-field=date] input').fill(friday);
    await press('Check availability');
    const offer=site.getByTestId('booking-option'),period=shown(friday)+', 8:00 AM – '+shown(friday,3)+', 8:00 AM';
    await offer.first().waitFor();
    assert.deepEqual((await offer.allInnerTexts()).map((text:string)=>text.split('\n').filter(Boolean)),[['Explorer',period,'16 seats remaining']]);
    await offer.click();
    await stage('QUOTED');
    const total=4*45000+2000,price='USD 1,820.00';
    for(const words of [period,'Island dock',price])await runtime.getByText(words,{exact:true}).first().waitFor();
    await press('Hold selection');
    await stage('HELD');
    await field('Full name').fill(contact.name);await field('Email address').fill(contact.email);await field('Phone number').fill(contact.phone);
    await press('Review booking');
    await stage('REVIEW');
    await runtime.getByText('This test payment cannot charge a card.',{exact:false}).waitFor();
    await press('Pay with test provider');
    await stage('CONFIRMED');
    const paid=states.at(-1),reference=await site.getByTestId('booking-reference').innerText();
    assert.deepEqual([paid.reference,paid.quote.total,paid.quote.option.start],[reference,total,friday+'T12:00:00.000Z']);
    await runtime.getByText('No real money was charged.',{exact:false}).waitFor();
    await site.reload();
    await stage('CONFIRMED');
    assert.equal(await site.getByTestId('booking-reference').innerText(),reference);
    assert.deepEqual(wrong,[]);
    pass('A customer on the website finds the departure, books for four with an extra, pays with the test provider and has a reference that is still there after a reload');

    await reconcile(work.pool,{id:'shared',site:{siteId,key:'island',initial:{activeVersionId},service:trip,owner},total,quantity:4,bufferMinutes:0,addonId:'snorkel_set',guests:4,contact},paid);
    // The server starts again at this very moment. The confirmation is not lost and goes out once.
    await work.restart();
    const mails=async()=>(await work.pool.query("select subject,body,automatic from lumin.outbound_messages where tenant_id=$1 and state='sent'",[owner.tenant])).rows;
    for(let n=0;n<60&&!(await mails()).length;n++)await new Promise(done=>setTimeout(done,250));
    const [mail,...more]=await mails();
    assert.deepEqual([mail?.automatic,mail?.subject,more],['confirmation','Your booking '+reference+' is confirmed',[]]);
    for(const words of ['Hello Maria Lopez','Date: '+shown(friday),'Time: 08:00 AM','Total: $1,820.00'])assert.ok(mail.body.includes(words),words);
    await page.goto(built.portal+'/bookings');
    for(const words of ['1 of 1 bookings',reference,'Maria Lopez · '+shown(friday)+', 8:00 AM','Quantity 4',price,'Payment · Succeeded'])await page.getByText(words,{exact:false}).first().waitFor();
    await page.goto(built.portal+'/operator');
    await page.getByRole('button',{name:'Sent messages'}).click();
    for(const words of [mail.subject,'Automatic confirmation','No live delivery through this connection.'])await page.getByText(words,{exact:false}).first().waitFor();
    pass('Booking, payment, hold, boat, guests, customer and history agree in the database. One confirmation goes out through the test connection, and the owner finds both');

    // The assistant knows the booking, and not how to reach the customer.
    let heard='';
    await page.getByRole('button',{name:'Conversations'}).click();
    work.script.push({content:[call('call_list','list_bookings',{}),call('call_sales','get_sales',{from:friday,to:friday})]},async(request:any)=>{heard=JSON.stringify(request.messages.at(-1));return say('Four guests on Friday, 1,820 dollars.') as any;});
    const talk=page.locator('.assistant-talk').first();
    await ask(talk,'Who comes on Friday, and what do we earn?','act',owner);
    await talk.getByText('Four guests on Friday, 1,820 dollars.').waitFor();await answered(talk);
    for(const words of [reference,'Maria Lopez',friday+'T08:00','1820.00'])assert.ok(heard.includes(words),words+' in '+heard);
    for(const secret of [contact.email,contact.phone])assert.ok(!heard.includes(secret),'the AI does not get '+secret);
    pass('Asked about it, the assistant reads the same booking and the same amount, without the address or the number of the customer');
    await visitor.close();
    await page.context().close();
    assert.equal(versions.length,2);
  }finally{checkout.close();}
};
