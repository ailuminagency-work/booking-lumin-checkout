// node --import ./apps/api/scripts/deny-external-network.mjs --import tsx scripts/assistant-acceptance.mts /path/to/playwright-core/index.mjs [story …]
// The assistant in the built Portal, from a new business to its daily work. Local browser and disposable PostgreSQL only.
// Simulated evidence: the answers of the AI come from a script, payments are tests, and nobody gets a message.
import assert from 'node:assert/strict';
import {writeFile} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {ModelProblem} from '@lumin/assistant';
import {pricePage,rowsOf,wordFile} from './assistant-files.mts';
import {buildPortal,call,say,serveWorkspace,use,type Owner,type Workspace} from './assistant-harness.mts';
import {scenarios} from './assistant-scenarios.mts';
import {stories as longStories} from './assistant-stories.mts';
import {dangers} from './assistant-dangers.mts';
import {lifecycle} from './assistant-lifecycle.mts';
import {withWaveOneDatabase} from './wave1-postgres.mjs';

assert.ok(process.execArgv.some((arg,index,args)=>args[index-1]==='--import'&&resolve(arg)===resolve('apps/api/scripts/deny-external-network.mjs')),'Use network denial guard');
assert.ok(process.argv[2],'Specify the installed Playwright index.mjs');
const {chromium}=await import(pathToFileURL(resolve(process.argv[2])).href),only=process.argv.slice(3);
const built=await buildPortal();
console.log('Evidence',built.report);
const proof:Record<string,any>={status:'INCOMPLETE',evidence:'simulated: scripted answers, synthetic sign-in, disposable PostgreSQL',checks:[] as string[],layouts:[] as string[]};
const pass=(message:string)=>{proof.checks.push(message);console.log('PASS',message);};
// The first one is what is left of a small screen that is enlarged four times.
const VIEWPORTS=[[320,640],[390,844],[768,1024],[1440,900],[2560,1440],[5120,1440]] as const;

await withWaveOneDatabase(async(pool,postgres)=>{
  proof.postgres=postgres;
  await pool.query("insert into public.confirmable_payment_providers(provider,note) values('staging_mock','assistant acceptance') on conflict do nothing");
  const work=await serveWorkspace(pool,built),errors:string[]=[],network:string[]=[];
  const browser=await chromium.launch({headless:true,chromiumSandbox:true,args:['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'],
    ...(process.platform==='linux'&&process.env.CI==='true'?{executablePath:'/usr/bin/google-chrome'}:{})});
  proof.chromium=browser.version();
  async function open(owner:Owner,viewport:readonly [number,number]=[1440,900],over={}){
    const context=await browser.newContext({viewport:{width:viewport[0],height:viewport[1]},locale:'en-US',timezoneId:'America/Aruba',serviceWorkers:'block',ignoreHTTPSErrors:true,...over}),page=await context.newPage();
    page.setDefaultTimeout(12000);
    page.on('pageerror',(error:Error)=>errors.push(owner.name+': '+error.message));
    page.on('requestfailed',(request:any)=>network.push(request.method()+' '+request.url().split('?')[0]+' '+request.failure()?.errorText));
    page.on('response',(answer:any)=>{if(answer.status()>=400)network.push(answer.status()+' '+answer.request().method()+' '+answer.url().split('?')[0]);});
    await page.goto(built.portal);
    await page.getByLabel('Email',{exact:true}).fill(owner.email);
    await page.getByLabel('Password',{exact:true}).fill(owner.password);
    await page.getByRole('button',{name:'Sign in',exact:true}).click();
    await page.getByRole('button',{name:'Sign out',exact:true}).waitFor();
    return page;
  }
  try{
    const tools={work,built,viewports:VIEWPORTS,pass,open,openPanel:(page:any)=>openPanel(page),answered:(root:any)=>answered(root),ask:(root:any,words:string,mode:'act'|'explain',owner:Owner)=>ask(root,words,mode,owner),carryOut};
    const {edit,comfort}=scenarios(tools),{wholeSetup,travel}=longStories(tools),{security,recovery}=dangers(tools);
    const stories={setUp,wholeSetup,besidePages,edit,pictures,files,arrangeForm,handoff,travel,lifecycle:lifecycle(tools),security,recovery,comfort,layouts} as Record<string,(work:Workspace)=>Promise<void>>;
    const tour=await work.signUp('TOURS_EXPERIENCES','Island Tours');
    const panel=(page:any)=>page.getByRole('dialog',{name:'Operator AI'});
    const openPanel=async(page:any)=>{await page.getByRole('button',{name:/^Open Operator AI/}).click();await panel(page).getByRole('textbox',{name:'Question'}).waitFor();return panel(page);};
    /** Until the answer is complete. */
    const answered=(root:any)=>root.getByRole('textbox',{name:'Question'}).waitFor({timeout:30000});
    const ask=async(root:any,words:string,mode:'act'|'explain'='act',owner=tour)=>{
      await work.rest(owner);
      await root.getByLabel('Mode').selectOption(mode);
      await root.getByRole('textbox',{name:'Question'}).fill(words);
      await root.getByRole('button',{name:'Send',exact:true}).click();
    };
    /** What is saved, read through the owner functions like the Portal does. */
    const catalog=(owner:Owner)=>work.areas.inventory!.read(owner.actor,owner.tenant);

    /** A new business, set up by one question and one approval, on the first page. */
    async function setUp(){
      const page=await open(tour),root=await openPanel(page);
      work.model.demo=true;
      await ask(root,'Set up my business');
      await root.getByRole('button',{name:'Stop',exact:true}).waitFor();
      await answered(root);
      assert.deepEqual((await catalog(tour)).services,[],'nothing is created before the approval');
      pass('One question prepares a whole business, and nothing is saved before the owner approves');
      const cards=await root.locator('.assistant-proposal').count();
      await root.getByRole('button',{name:'Approve all'}).click();
      await root.locator('.assistant-proposal[data-state=applied]').nth(cards-1).waitFor({timeout:30000});
      await root.getByRole('button',{name:'Show the change'}).click();
      assert.deepEqual((await catalog(tour)).services.map(service=>[service.name,service.active]),[['Sunset tour',true]]);
      work.model.demo=false;
      pass('One approval creates location, boat, trip, hours and form through the owner functions');
      await page.context().close();
    }
    /** The same conversation on every page, and the page is known to the assistant. */
    async function besidePages(){
      const page=await open(tour),service=(await catalog(tour)).services[0]!;
      await page.getByRole('link',{name:'Services',exact:true}).click();
      // The pointer leaves the menu, which opens over the list while it rests there.
      await page.mouse.move(335,150);
      await page.getByRole('link',{name:service.name,exact:true}).first().click();
      const root=await openPanel(page);
      await root.getByText('Knows this page: Services, the open service').waitFor();
      let heard='';
      work.script.push(async request=>{heard=JSON.stringify(request.messages.at(-1));return {content:[{type:'text',text:'One moment.'},...(use('get_catalog',{ids:[service.id]}) as {content:any[]}).content]};},
        say('This trip costs what the card on the page says.'));
      await ask(root,'What does this cost?','explain');
      await root.getByText('This trip costs what the card on the page says.').waitFor();
      assert.ok(heard.includes(service.id),'the server names the open record');
      assert.ok(!heard.includes(service.name),'and only its id');
      pass('A question from the page of a service reaches the assistant with the id that the server has found itself');

      work.script.push(use('propose_service_changes',{changes:[{service_id:service.id,price:'95'}]}),say('The new price waits for you.'));
      await ask(root,'Make it 95 dollars');
      await root.getByRole('button',{name:'Approve',exact:true}).waitFor();
      // The card stays while the owner looks something up elsewhere, and an address alone never approves anything.
      await page.getByRole('link',{name:'Calendar',exact:true}).click();
      await page.getByRole('heading',{level:1,name:/calendar/i}).first().waitFor();
      await root.getByText('Knows this page: Calendar').waitFor();
      assert.equal((await catalog(tour)).services[0]!.price,service.price);
      await root.getByRole('button',{name:'Approve',exact:true}).click();
      const sure=root.getByRole('button',{name:'Confirm approval'});
      if(await sure.isVisible().catch(()=>false))await sure.click();
      const link=root.getByRole('region',{name:'Result'}).last().getByRole('link',{name:new RegExp('^Service')});
      await link.waitFor();
      pass('A proposal stays open from page to page and is approved where the owner is');
      await link.click();
      await page.waitForURL('**/services/'+service.id);
      await page.getByText('$95.00').first().waitFor();
      pass('The result links to the changed service, which shows the new price');

      // What is chosen on a page without standing in its address.
      const unit=(await catalog(tour)).resources[0]!;
      await page.getByRole('link',{name:'Availability',exact:true}).first().click();
      await page.getByLabel('Schedule for').selectOption(unit.id);
      await root.getByText(/^Knows this page: .+, the open unit/).waitFor();
      work.script.push(async request=>{heard=JSON.stringify(request.messages.at(-1));return say('It follows the hours of the business.') as any;});
      await ask(root,'When is this open?','explain');
      await root.getByText('It follows the hours of the business.').waitFor();
      assert.ok(heard.includes('where one unit is open: '+unit.id)&&!heard.includes(unit.name),heard);
      await page.getByLabel('Schedule for').selectOption('business');
      await root.getByText(/^Knows this page: .+, the open unit/).waitFor({state:'detached'});
      pass('On Availability the assistant learns which schedule is chosen, and forgets it with the choice');

      await page.reload();
      const again=panel(page);
      await again.getByText('Make it 95 dollars').waitFor();
      pass('After a reload the same owner finds the panel and the conversation again');
      await again.getByRole('button',{name:'Open full page'}).click();
      await page.getByRole('heading',{level:1,name:'Operator AI'}).waitFor();
      await page.getByText('Make it 95 dollars').waitFor();
      assert.equal(await page.getByRole('button',{name:/^Open Operator AI/}).count(),0);
      pass('The full page shows the same conversation, without a second assistant beside it');
      await page.context().close();
    }
    /** A picture from the owner's computer becomes the cover of a service. The AI reads its description, only the owner sees it, and the published form stays as it is. */
    async function pictures(){
      const page=await open(tour),service=(await catalog(tour)).services[0]!,media=work.areas.media!,form=()=>work.areas.journey!.read(tour.actor,tour.tenant,service.id),before=await form();
      const library=()=>media.read(tour.actor,tour.tenant),root=await openPanel(page);
      const file=await page.evaluate(()=>{
        const canvas=Object.assign(document.createElement('canvas'),{width:960,height:540}),paint=canvas.getContext('2d')!,sky=paint.createLinearGradient(0,0,0,540);
        sky.addColorStop(0,'#2b2f77');sky.addColorStop(.6,'#ff8f5a');sky.addColorStop(1,'#134e6f');paint.fillStyle=sky;paint.fillRect(0,0,960,540);
        return canvas.toDataURL('image/png').split(',')[1]!;
      });
      await root.getByLabel('Mode').selectOption('act');
      await root.getByText('Add a picture for a service').click();
      await root.getByLabel(/^Picture for the Media library/).setInputFiles({name:'IMG_4711.png',mimeType:'image/png',buffer:Buffer.from(file,'base64')});
      // Enter in the description belongs to the picture, and never sends what is only half written below it.
      const shows=root.getByLabel('What it shows'),question=root.getByRole('textbox',{name:'Question'});
      await question.fill('Add the tour Sunset for $40 and');
      await shows.press('Enter');
      assert.equal(await question.inputValue(),'Add the tour Sunset for $40 and');
      await question.fill('');
      await shows.fill('Boat at sunset');
      await shows.press('Enter');
      await root.getByText('Saved in your Media library. Now say').waitFor();
      const words=await root.getByRole('textbox',{name:'Question'}).inputValue(),asset=(await library()).assets.find(({altText})=>altText==='Boat at sunset')!;
      assert.equal(words,'Use "Boat at sunset" as the cover of ');
      const heard:string[]=[],then=(answer:unknown)=>async(request:any)=>{heard.push(JSON.stringify(request));return answer as any;};
      work.script.push(then(use('list_pictures',{search:'sunset'})),then(use('propose_service_pictures',{changes:[{service_id:service.id,picture_id:asset.id}]})),then(say('The new cover waits for you.')));
      await ask(root,words+service.name);
      const picture=root.locator('.assistant-proposal[data-state=waiting]').getByRole('img',{name:'"Boat at sunset"'});
      await picture.waitFor();
      assert.ok(await picture.evaluate((image:HTMLImageElement)=>image.decode().then(()=>image.naturalWidth>0)));
      // The question field has come back below the card, and the picture is still in sight.
      await answered(root);
      const [frame,box]=[await root.boundingBox(),await picture.boundingBox()];
      assert.ok(box.y>=frame.y&&box.y+box.height<=frame.y+frame.height,'the picture can be seen before the decision: '+JSON.stringify([frame,box]));
      await page.screenshot({path:join(built.report,'picture-card.png'),animations:'disabled'});
      assert.deepEqual((await library()).covers,[],'nothing before the approval');
      assert.ok(heard.length===3&&heard.join().includes('Boat at sunset'));
      assert.doesNotMatch(heard.join(),/base64|data:image|storageKey|\/assets\//,'the picture itself never goes to the AI');
      pass('The owner puts a picture into the media library from the chat and sees it on the card, and the AI only reads its description');
      await root.getByRole('button',{name:'Approve',exact:true}).click();
      await root.getByRole('region',{name:'Result'}).last().getByRole('link',{name:new RegExp('^Service')}).click();
      await page.waitForURL('**/services/'+service.id);
      for(const again of [false,true]){
        if(again)await page.reload();
        await page.getByText('Cover from Media').first().waitFor();
        assert.ok(await page.locator('img.catalog-cover').first().evaluate((image:HTMLImageElement)=>image.decode().then(()=>image.naturalWidth>0)));
      }
      assert.deepEqual([(await library()).covers,await form()],[[{serviceId:service.id,assetId:asset.id}],before]);
      pass('The approved cover is on the service, also after a reload, and the published booking form did not change');
      await page.goto(built.portal+'/media');
      await page.getByRole('button',{name:'Manage',exact:true}).first().click();
      const beside=panel(page);
      await beside.getByText(/^Knows this page: .+, the open picture/).waitFor();
      heard.length=0;
      work.script.push(then(use('list_pictures',{search:asset.id})),then(say('It is the cover of one service.')));
      await ask(beside,'Where is this used?','explain');
      await beside.getByText('It is the cover of one service.').waitFor();
      assert.ok(heard[0]!.includes('where one picture is open: '+asset.id)&&heard[1]!.includes(service.name),'the open picture, by its id: '+heard[0]!.slice(-900));
      pass('In the Media library the assistant learns which picture is open');
      await page.context().close();
    }
    /** A price list as PDF, Word and CSV becomes services. A script stands in for the AI, but it only gets what the browser has read from the files. */
    async function files(){
      const owner=await work.signUp('HOUSEKEEPING','Bright Homes');
      work.model.kind='claude';
      try{
        const page=await open(owner);
        let root=await openPanel(page);
        const pdf=[['Service','Price','Time'],['Standard clean','$120.00','120 min'],['Deep clean & polish','$240','240 min'],['Window cleaning','$60','on request'],['Move-out clean','$310','300 min']],
          word=[['Service','Price','Time'],['Ironing','$35','60 min'],['Oven cleaning','$45','45 min'],['Balcony','$25','30 min']];
        const paper=await page.context().newPage();
        await paper.setContent(pricePage('Bright Homes price list',pdf));
        const printed=await paper.pdf({format:'A4'});
        await paper.close();
        const input=()=>root.getByLabel(/^Service list/),choose=(...list:{name:string;data:Buffer|string}[])=>input().setInputFiles(list.map(({name,data})=>({name,mimeType:'application/octet-stream',buffer:Buffer.from(data as string)})));
        const openFiles=async()=>{await root.getByLabel('Mode').selectOption('act');if(!await input().isVisible())await root.getByText('Add service or package details from a file').click();};
        await openFiles();
        const letter=wordFile('More of our work',word);
        for(const [name,data,words] of [['prices.xlsx','PK','CSV UTF-8'],['photo.pdf','JFIF','readable PDF'],['cut.pdf',printed.subarray(0,90),'readable PDF'],['cut.docx',letter.subarray(0,200),'readable PDF'],
          ['old.docx',Buffer.from([0xd0,0xcf,0x11,0xe0,0,0,0,0]),'end in .docx'],['bytes.csv',Buffer.from([0x57,0xfc]),'UTF-8'],['empty.txt','','readable PDF']] as const){
          await choose({name,data:data as Buffer});
          await root.getByRole('alert').filter({hasText:words}).waitFor();
          assert.equal(await root.getByLabel('Text to add').count(),0,name);
        }
        pass('Broken, protected, unsupported and empty files are refused with a way out, and nothing of them is sent');

        await choose({name:'Bright Homes.pdf',data:printed},{name:'more.docx',data:letter},{name:'note.txt',data:'Gate code of Mrs Miller 4711'});
        const text=root.getByLabel('Text to add');
        await text.waitFor();
        const shown=await text.inputValue();
        for(const row of [...pdf,...word])assert.ok(shown.includes(row.join(' | ')),row.join(' | ')+' in '+shown);
        assert.ok(shown.includes('Mrs Miller'));
        // The owner takes out what is nobody's business.
        await text.fill(shown.replace(/\n+File 3\n.*$/s,''));
        await root.getByRole('button',{name:'Add reviewed text to question'}).click();
        const heard:string[]=[],propose=async(request:any)=>{
          heard.push(JSON.stringify(request.messages));
          // It forgets the last row and makes up the duration that is not there, like an AI could.
          const rows=rowsOf(request.messages).slice(0,-1);
          return {content:[call('call_'+Date.now(),'propose_new_services',{services:rows,jobs_at_the_same_time:1})]};
        };
        work.script.push(propose,say('Six services wait for you.'));
        await ask(root,'Add these services','act',owner);
        await root.getByText('Six services wait for you.').waitFor({timeout:30000});
        await answered(root);
        assert.ok(heard[0]!.includes('Oven cleaning | $45 | 45 min')&&!heard[0]!.includes('Mrs Miller')&&!heard[0]!.includes('Bright Homes.pdf'),'only what the owner has reviewed');
        await root.getByText('Not found in your file or in what you wrote: Duration 1 hour of "Window cleaning".',{exact:false}).waitFor();
        await root.getByText('1 line of it is on no card').click();
        await root.getByText('Balcony | $25 | 30 min').waitFor();
        await page.screenshot({path:join(built.report,'file-card.png'),animations:'disabled'});
        assert.deepEqual((await catalog(owner)).services,[],'nothing before the approval');
        await root.getByRole('button',{name:'Approve',exact:true}).click();
        await root.locator('.assistant-proposal[data-state=applied]').waitFor({timeout:30000});
        const saved=async()=>(await catalog(owner)).services.map(service=>service.name+' '+service.price/100+' '+service.durationMinutes).sort();
        assert.deepEqual(await saved(),['Deep clean & polish 240 240','Ironing 35 60','Move-out clean 310 300','Oven cleaning 45 45','Standard clean 120 120','Window cleaning 60 60']);
        pass('A PDF and a Word file are read in the browser, reviewed and proposed. A made-up value and a forgotten row are named, and the approved services are saved as they are in the files');

        // A long list, interrupted in the middle by the provider and by a reload.
        const long=Array.from({length:76},(_,n)=>['Office '+(n+1)+' with kitchen, meeting room and both bathrooms',String(200+n),String(60+n*5)+' min'].join(';')),list={name:'offices.csv',data:'Service;Price;Time\n'+long.join('\n')};
        const every=async(request:any)=>{const rows=rowsOf(request.messages);return {content:Array.from({length:Math.ceil(rows.length/10)},(_,n)=>call('call_'+n+'_'+Date.now(),'propose_new_services',{services:rows.slice(n*10,n*10+10)}))};};
        await root.getByRole('button',{name:'Close',exact:true}).click();
        await openFiles();
        await choose(list);
        await root.getByText(/^2 parts\. Look at each one\./).waitFor();
        await root.getByRole('button',{name:'Add reviewed 2 parts to question'}).click();
        work.script.push(every,say('Part one is ready.'),new ModelProblem('unavailable'));
        await ask(root,'Add our offices','act',owner);
        await root.getByText('This was not read to its end.',{exact:false}).waitFor({timeout:30000});
        // Another conversation takes nothing away, and nothing goes along with it by itself.
        const questions=async()=>(await pool.query('select count(*)::int as n from lumin.assistant_turns where tenant_id=$1',[owner.tenant])).rows[0].n,before=await questions();
        await root.getByRole('button',{name:'New conversation'}).click();
        await root.getByText('Ask about your business or prepare a change.',{exact:false}).waitFor();
        await root.getByRole('group',{name:'Reviewed files'}).getByText('Part 2 of 2').first().waitFor();
        await page.waitForTimeout(300);
        assert.equal(await questions(),before);
        await page.reload();
        root=panel(page);
        await answered(root);
        await openFiles();
        await root.getByText('Part 2 of 2 is next: offices.csv',{exact:false}).waitFor();
        await choose(list);
        await root.getByText('1 of them was read before.',{exact:false}).waitFor();
        await root.getByRole('button',{name:'Add reviewed 1 part to question'}).click();
        await work.rest(owner);
        work.script.push(every,say('That was all.'));
        await root.getByRole('button',{name:'Go on with part 2 of 2'}).click();
        await root.getByText('All 2 parts are read.').waitFor({timeout:30000});
        await root.getByRole('button',{name:'Approve all'}).click();
        await root.locator('.assistant-proposal[data-state=waiting]').first().waitFor({state:'detached',timeout:60000});
        assert.deepEqual((await saved()).filter(name=>name.startsWith('Office')),long.map(row=>row.split(';')).map(([name,price,time])=>[name,price,time!.split(' ')[0]].join(' ')).sort(),'every row once');
        const kept=(await pool.query("select count(*)::int as n from lumin.assistant_messages where tenant_id=$1 and (content::text like '%untrustedCatalogText%' or content::text like '%Mrs Miller%')",[owner.tenant])).rows[0].n;
        assert.equal(kept,0,'no file is kept in a conversation');
        pass('A list of 76 rows is read in parts. After a failure, in another conversation and after a reload it is still there and goes on with the next part, and every row is saved exactly once');
        await page.context().close();
      }finally{work.model.kind='simulated';}
    }
    /** One question that prepares all of this, approved with one button. */
    async function carryOut(page:any,owner:Owner,words:string,calls:[name:string,input:object,ref?:string][]){
      const root=await openPanel(page);
      let heard:{is_error?:boolean;content:string}[]=[];
      work.script.push({content:calls.map(([name,input,ref],index)=>call('call_'+index+'_'+Date.now(),name,{...input,...(ref?{ref}:{})}))},
        async(request:any)=>{heard=request.messages.at(-1).content;return say('It is all prepared.') as any;});
      await ask(root,words,'act',owner);
      await root.getByText('It is all prepared.').waitFor({timeout:30000});
      assert.deepEqual(heard.filter(item=>item.is_error).map(item=>item.content),[]);
      const button=calls.length>1?root.getByRole('button',{name:'Approve all'}):root.getByRole('button',{name:'Approve',exact:true});
      await button.click();
      await root.locator('.assistant-proposal[data-state=applied]').nth(calls.length-1).waitFor({timeout:30000});
      await page.keyboard.press('Escape');
    }
    /** The booking form of a trip is arranged by words: the assistant chooses, the owner applies, saves and publishes. */
    async function arrangeForm(){
      const owner=await work.signUp('TOURS_EXPERIENCES','Family Getaways'),page=await open(owner),days=Object.fromEntries(['monday','tuesday','wednesday','thursday','friday','saturday','sunday'].map(day=>[day,'08:00-18:00']));
      await carryOut(page,owner,'We take families out to the island on our catamaran for 12 people, 75 dollars each, with snorkeling and lunch as extras',[
        ['propose_location',{name:'Harbour',address:'1 Main Street',type:'shop'},'place'],['propose_new_units',{units:[{name:'Catamaran',type:'boat',shared:true,capacity:12,location_id:'ref:place'}]},'boat'],
        ['propose_new_services',{services:[{name:'Family getaway',kind:'shared_tour',price:'75',duration_minutes:180,unit_id:'ref:boat',location_id:'ref:place',extras:[{name:'Snorkeling',price:'25'},{name:'Island lunch',price:'18'}]}]},'trip'],
        ['propose_hours',{for:'business',days}],['propose_hours',{for:'services',service_ids:['ref:trip'],notice:'2 hours',book_ahead_days:60,start_every_minutes:60}],
        ['propose_booking_form',{service_ids:['ref:trip'],publish:true}]]);
      const service=(await catalog(owner)).services[0]!,form=()=>work.areas.journey!.read(owner.actor,owner.tenant,service.id),before=await form();
      assert.equal(before.versions.length,1);
      await page.goto(built.portal+'/booking-journey?view=arrange&service='+service.id);
      await page.getByRole('heading',{name:'How should customers book?'}).waitFor();
      await page.getByText('A script answers instead of the AI').waitFor();
      let asked='';
      const words=async(text:string,first=false)=>{
        asked=text;
        await page.getByLabel(first?'Describe your booking journey':'Refine arrangement').fill(text);
        await page.getByRole('button',{name:first?'Suggest arrangements':'Update suggestions'}).click();
      };
      /** The one suggestion that is shown for these words: its name and its screens. */
      const shown=async(layout:string,screens:number,extras:boolean)=>{
        await page.locator('.ja-compare aside > p').first().filter({hasText:asked}).waitFor();
        await page.locator('.ja-options article strong',{hasText:new RegExp('^'+screens+' screens?')}).waitFor();
        assert.deepEqual(await page.getByRole('radio').evaluateAll((all:any[])=>all.map(item=>item.labels[0].textContent)),[layout]);
        assert.equal(/Add-ons/.test(await page.locator('.ja-screens').innerText()),extras,layout+(extras?' shows':' hides')+' the add-ons');
        for(const step of ['Departure date','Guests','Check availability','Email address','Review booking','Test payment'])assert.match(await page.locator('.ja-screens').innerText(),new RegExp(step));
      };
      await words('I want customers to select travel dates, choose a family package, add attractions, enter their information and complete payment.',true);
      await shown('Guided steps',4,true);
      await words('Put it all in one card');await shown('All in one card',1,true);
      await words('Make it compact');await shown('Compact steps',2,true);
      await words('Without the add-ons');await shown('Compact steps',2,false);
      await words('Bring back the add-ons');await shown('Compact steps',2,true);
      await words('The payment gets its own screen');await shown('Compact steps',3,true);
      pass('Words arrange a booking form as one card, guided or compact, without and with the add-ons, one request after the other');
      await words('Skip the payment');
      await page.getByRole('alert').getByText('required steps stay under the service rules').waitFor();
      await page.getByRole('button',{name:'Use selected arrangement'}).and(page.locator(':disabled')).waitFor();
      work.script.push(new Error('the provider is away'));
      await words('Guided again');
      await page.getByRole('alert').getByText('The assistant could not rank these layouts').waitFor();
      await words('Guided steps');
      await shown('Guided steps',4,true);
      assert.deepEqual(await form(),before,'suggestions never reach the server');
      pass('A request against the rules of the service is refused, and a silent AI leaves everything as it was');
      await page.getByRole('button',{name:'Preview arrangement'}).click();
      await page.getByRole('region',{name:'Customer form preview'}).waitFor();
      await page.getByRole('button',{name:'Close preview'}).click();
      await page.getByRole('button',{name:'Use selected arrangement'}).click();
      assert.equal(await page.getByRole('combobox',{name:'Layout'}).inputValue(),'guided');
      assert.deepEqual(await form(),before);
      await page.getByRole('button',{name:'Save draft'}).click();
      await page.getByText('Draft saved and verified.').waitFor();
      const after=await form();
      assert.deepEqual(after.draft,{...before.draft,arrangement:{layout:'guided'}});
      assert.deepEqual([after.versions,after.activeVersionId,after.installationId],[before.versions,before.activeVersionId,before.installationId]);
      await page.goto(built.portal+'/booking-journey?service='+service.id);
      assert.equal(await page.getByRole('combobox',{name:'Layout'}).inputValue(),'guided');
      pass('The owner applies it to the draft and saves it, and what is published stays as it was until the owner publishes again');
      await page.context().close();
    }
    /** A service that the assistant has made, its journey and its look: the same service on every page, and a look that the owner sees before it is saved. */
    async function handoff(){
      const owner=await work.signUp('TOURS_EXPERIENCES','Reef Sailing'),page=await open(owner),days=Object.fromEntries(['monday','tuesday','wednesday','thursday','friday','saturday','sunday'].map(day=>[day,'08:00-20:00']));
      const sail={kind:'shared_tour',duration_minutes:120,unit_id:'ref:boat',location_id:'ref:place'};
      await carryOut(page,owner,'We sail in the morning for 60 dollars and at sunset for 80 dollars, on our sloop for 10 people. Champagne is an extra at sunset.',[
        ['propose_location',{name:'Pier',address:'2 Main Street',type:'shop'},'place'],['propose_new_units',{units:[{name:'Sloop',type:'boat',shared:true,capacity:10,location_id:'ref:place'}]},'boat'],
        ['propose_new_services',{services:[{...sail,name:'Morning sail',price:'60'},{...sail,name:'Sunset sail',price:'80',extras:[{name:'Champagne',price:'20'}]}]},'trips'],
        ['propose_hours',{for:'business',days}],['propose_hours',{for:'services',service_ids:['ref:trips','ref:trips.2'],notice:'2 hours',book_ahead_days:60,start_every_minutes:60}],
        ['propose_booking_form',{service_ids:['ref:trips','ref:trips.2'],publish:true}]]);
      const [morning,sunset]=['Morning sail','Sunset sail'] as const,services=(await catalog(owner)).services,id=services.find(service=>service.name===sunset)!.id,other=services.find(service=>service.name===morning)!.id;
      const forms=()=>Promise.all([id,other].map(service=>work.areas.journey!.read(owner.actor,owner.tenant,service))),published=await forms();
      assert.deepEqual(published.map(form=>form.versions.length),[1,1]);
      const root=await openPanel(page);
      await root.getByRole('link',{name:'Arrange booking journey for '+sunset}).click();
      await page.waitForURL('**/booking-journey?service='+id+'&view=arrange');
      const chosen=(name:string)=>page.locator('.content').getByRole('combobox',{name,exact:true});
      assert.equal(await chosen('Offering').inputValue(),id);
      await root.getByText('Knows this page: Booking form: steps and publishing, the open service').waitFor();
      await page.locator('.jc-offering').getByRole('link',{name:'Booking Form',exact:true}).click();
      await page.waitForURL('**/embed?service='+id);
      const stage=page.locator('.vs-stage .v5-appearance'),accent=()=>stage.evaluate((form:HTMLElement)=>form.style.getPropertyValue('--v5-accent'));
      /** The screens of this service in the order of its journey. What it does not have is offered as a sample only. */
      const screens=async()=>(await chosen('Preview screen').locator('option').allInnerTexts()).filter((name:string)=>!name.includes('· Sample'));
      await stage.waitFor();
      assert.equal(await chosen('Service').inputValue(),id);
      const withExtra=await screens();
      assert.ok(withExtra[0]===sunset&&withExtra.some((name:string)=>/add-ons/i.test(name)),withExtra.join());
      await chosen('Service').selectOption(other);
      await page.waitForURL('**/embed?service='+other);
      await stage.getByText(morning).first().waitFor();
      assert.deepEqual(await screens(),[morning,...withExtra.slice(1).filter((name:string)=>!/add-ons/i.test(name))],'a service without extras has no screen for them');
      await chosen('Service').selectOption(id);
      await stage.getByText(sunset).first().waitFor();
      pass('From a new service to its journey and to its booking form the same service stays open, with exactly its own screens');

      await root.getByText('Knows this page: Look of the booking forms, the open service').waitFor();
      const heard:string[]=[],then=(answer:unknown)=>async(request:any)=>{heard.push(JSON.stringify(request.messages.at(-1)));return answer as any;},saved=()=>work.areas.appearance!.read(owner.actor,owner.tenant);
      work.script.push(then(use('get_form_look',{})),then(use('propose_form_look',{settings:[{name:'accent',value:'#0F766E'},{name:'buttonRadius',value:'36'}],save_as:'Reef'})),then(say('The new look waits for you.')));
      await ask(root,'Make it teal with round buttons, and keep it as Reef','act',owner);
      const preview=root.locator('.assistant-proposal[data-state=waiting] .proposal-look'),drawn=()=>preview.locator('.v5-appearance').evaluate((form:HTMLElement)=>['--v5-accent','--v5-buttonRadius'].map(name=>form.style.getPropertyValue(name)));
      await preview.waitFor();
      assert.deepEqual(await drawn(),['#0F766E','36px']);
      await preview.getByRole('button',{name:'Before'}).click();
      assert.deepEqual(await drawn(),['#7A5CFF','11px']);
      await preview.getByRole('button',{name:'After'}).click();
      await answered(root);
      for(const device of ['Tablet','Desktop','Mobile']){
        await preview.getByRole('button',{name:device+' preview'}).click();
        const [frame,form]=[await preview.boundingBox(),await preview.locator('.v5-appearance').boundingBox()];
        assert.ok(form.x>=frame.x-1&&form.x+form.width<=frame.x+frame.width+1&&form.width>150,device+' is drawn inside the card: '+JSON.stringify([frame,form]));
        await page.screenshot({path:join(built.report,'look-card-'+device.toLowerCase()+'.png'),animations:'disabled'});
      }
      assert.deepEqual([(await saved()).design,await accent()],[null,'#7A5CFF'],'nothing before the approval');
      assert.doesNotMatch(heard.join(),/#bl5-/,'the stored design is of no use to the AI');
      pass('A look asked for in words is drawn on the card before it is saved, as it is today and as it would be, for three widths');
      await root.getByRole('button',{name:'Approve',exact:true}).click();
      await root.getByRole('region',{name:'Result'}).last().getByRole('link',{name:/^Booking Form/}).waitFor();
      await root.getByRole('button',{name:'Show the change'}).click();
      await page.waitForFunction(()=>document.querySelector<HTMLElement>('.vs-stage .v5-appearance')?.style.getPropertyValue('--v5-accent')==='#0F766E');
      assert.equal(await chosen('Service').inputValue(),id,'the page still shows the same service');
      assert.deepEqual((await saved()).themes.map(({name})=>name),['Reef']);
      assert.deepEqual(await forms(),published,'no draft, no version and no website knows about it');
      pass('The approved look is on the Booking Form page of the same service, and what is published did not change');
      // Drawn on a card, a form looks like on its page: nothing of the panel around it shows through.
      await page.getByRole('button',{name:'Mobile preview'}).first().click();
      await root.getByText('Review proposal').last().click();
      const card=root.locator('.proposal-look').last(),looks=(form:any)=>form.evaluate((node:HTMLElement)=>Object.fromEntries(['shell','progress-label','phase','fill','card','title','description','image','options','choice','field','field] > span,[data-v5=field] input','calendar','slots','slots] button','checkout','summary','payment','button','back']
        .flatMap(part=>{
          const found=node.querySelector('[data-v5='+(part.includes(']')?part:part+']'));
          if(!found)return [];
          const style=getComputedStyle(found);
          return [[part,Object.fromEntries(['color','background-color','background-image','border-top-width','border-top-color','border-top-left-radius','font-family','font-size','font-weight','line-height','margin-top','margin-bottom','padding-top','padding-left','min-height','display','box-shadow','text-align','white-space','opacity']
            // A smaller drawing rounds its lines to whole points of the screen. And the page wraps each part, so that "no smallest height" has two names.
            .map(name=>[name,style.getPropertyValue(name).replace(/[\d.]+px/g,size=>Math.round(parseFloat(size))+'px').replace(/^auto$/,'0px')]))]];
        })));
      for(const [mine,theirs] of [['Extras','Add-ons'],['Date and time','Scheduling · Sample'],['Details','Full name'],['Payment','Test payment']] as const){
        await card.getByLabel('Screen').selectOption({label:mine});
        await chosen('Preview screen').selectOption({label:theirs});
        // A screen of the form fades in. Compared is what stays.
        await page.evaluate(()=>Promise.all(document.getAnimations().filter(item=>Number.isFinite(item.effect?.getComputedTiming().endTime)).map(item=>item.finished.catch(()=>undefined))));
        const [here,there]=[await looks(card.locator('.v5-appearance')),await looks(stage)],shared=Object.keys(here).filter(part=>part in there);
        assert.ok(shared.length>7,mine+': '+shared.join());
        for(const part of shared)assert.deepEqual(here[part],there[part],part+' of '+mine);
      }
      pass('On the card the form is drawn exactly like on the Booking Form page: buttons, choices, fields, calendar and payment');
      await page.context().close();
    }
    /** Nothing is wider than the screen, hidden behind the panel for good, or out of reach. */
    async function layouts(){
      const first=await open(tour),chat=await openPanel(first);
      work.script.push(use('propose_form_look',{settings:[{name:'accent',value:'#BE123C'},{name:'layout',value:'split'}]}),say('This look waits for you.'));
      await ask(chat,'A red form with the picture beside the text');
      await chat.locator('.proposal-look').waitFor();
      await answered(chat);
      await first.context().close();
      await Promise.all(VIEWPORTS.map(async viewport=>{
        const page=await open(tour,viewport),name=viewport.join('x');
        const check=async(what:string)=>{
          await page.evaluate(async()=>{await document.fonts.ready;await new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)));});
          const issues=await page.evaluate(()=>{
            const width=document.documentElement.clientWidth,height=innerHeight,found:string[]=document.documentElement.scrollWidth>width+1?['page wider than the screen']:[];
            const box=document.querySelector('.assistant-panel:not([hidden])'),frame=box?.getBoundingClientRect();
            if(frame&&(frame.left<-1||frame.right>width+1||frame.top<-1||frame.bottom>height+1))found.push('panel outside the screen');
            if(box&&box.scrollWidth>box.clientWidth+1)found.push('panel scrolls sideways');
            for(const item of box?.querySelectorAll('button,a,input,select,textarea,summary')??[]){
              const {left,right,width:wide}=item.getBoundingClientRect();
              if(wide>0&&(left<frame!.left-1||right>frame!.right+1))found.push('outside the panel: '+(item.getAttribute('aria-label')??item.textContent));
            }
            // On a wide screen the page stays usable beside the panel.
            const covered=frame&&width>=1280?[...document.querySelectorAll('.content :is(button,a,input,select)')].filter(item=>!box!.contains(item)&&item.getBoundingClientRect().right>frame.left+1&&item.getBoundingClientRect().width>0):[];
            if(covered.length)found.push('covered by the panel: '+covered.map(item=>item.getAttribute('aria-label')??item.textContent).join(', '));
            const button=document.querySelector('.assistant-launcher')?.getBoundingClientRect();
            if(button&&(button.right>width||button.bottom>height||button.width<44||button.height<44))found.push('the button is cut off or too small to touch');
            return found;
          });
          assert.deepEqual(issues,[],what+' at '+name);
          await page.screenshot({path:join(built.report,what+'-'+name+'.png'),animations:'disabled'});
          proof.layouts.push(what+' '+name);
        };
        await page.goto(built.portal+'/services');
        await page.getByRole('heading',{level:1,name:'Services'}).waitFor();
        await check('closed');
        await openPanel(page);
        await panel(page).locator('.proposal-look .v5-appearance').waitFor();
        await check('panel');
        await page.keyboard.press('Escape');
        await page.goto(built.portal+'/operator');
        await page.locator('.proposal-look .v5-appearance').waitFor();
        await check('operator');
        await page.goto(built.portal+'/booking-journey?view=arrange&service='+(await catalog(tour)).services[0]!.id);
        await page.getByLabel('Describe your booking journey').fill('Compare the options');
        await page.getByRole('button',{name:'Suggest arrangements'}).click();
        await page.getByRole('radio').nth(2).waitFor();
        await check('arrange');
        await page.context().close();
      }));
      pass('Button, panel, full page and the suggestions for a booking form fit on six screens from 320 to 5120 points');
    }
    for(const [name,story] of Object.entries(stories))if(!only.length||only.includes(name))await story(work);
    assert.deepEqual(errors,[],'no page may break');
    // Only what a story breaks on purpose.
    assert.deepEqual(work.reports.filter((event:any)=>/broken|failed/.test(event.event)&&event.route!=='/api/assistant/arrangement'),[]);
    proof.status=only.length?'PARTIAL':'PASS';
  }catch(error){
    // What the owner would have seen.
    for(const [index,page] of browser.contexts().flatMap((context:any)=>context.pages()).entries()){
      await page.screenshot({path:join(built.report,'failed-'+index+'.png')}).catch(()=>undefined);
      console.log('FAILED ON',page.url(),JSON.stringify((await page.locator('body').innerText().catch(()=>'')).slice(-1500)));
    }
    console.log('PAGE ERRORS',errors,'NETWORK',network.slice(-12),'SERVER',JSON.stringify(work.reports.slice(-3)));
    throw error;
  }finally{
    await writeFile(join(built.report,'result.json'),JSON.stringify(proof,null,2));
    await browser.close();
    await work.close();
  }
});
console.log(proof.status,proof.checks.length+' checks',built.report);
