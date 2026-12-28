// node --import ./apps/api/scripts/deny-external-network.mjs --import tsx scripts/assistant-acceptance.mts /path/to/playwright-core/index.mjs [story …]
// The assistant in the built Portal, from a new business to its daily work. Local browser and disposable PostgreSQL only.
// Simulated evidence: the answers of the AI come from a script, payments are tests, and nobody gets a message.
import assert from 'node:assert/strict';
import {writeFile} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {buildPortal,say,serveWorkspace,use,type Owner,type Workspace} from './assistant-harness.mts';
import {withWaveOneDatabase} from './wave1-postgres.mjs';

assert.ok(process.execArgv.some((arg,index,args)=>args[index-1]==='--import'&&resolve(arg)===resolve('apps/api/scripts/deny-external-network.mjs')),'Use network denial guard');
assert.ok(process.argv[2],'Specify the installed Playwright index.mjs');
const {chromium}=await import(pathToFileURL(resolve(process.argv[2])).href),only=process.argv.slice(3);
const built=await buildPortal();
console.log('Evidence',built.report);
const proof:Record<string,any>={status:'INCOMPLETE',evidence:'simulated: scripted answers, synthetic sign-in, disposable PostgreSQL',checks:[] as string[],layouts:[] as string[]};
const pass=(message:string)=>{proof.checks.push(message);console.log('PASS',message);};
const VIEWPORTS=[[390,844],[768,1024],[1440,900],[2560,1440],[5120,1440]] as const;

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
    const stories={setUp,besidePages,layouts} as Record<string,(work:Workspace)=>Promise<void>>;
    const tour=await work.signUp('TOURS_EXPERIENCES','Island Tours');
    const panel=(page:any)=>page.getByRole('dialog',{name:'Operator AI'});
    const openPanel=async(page:any)=>{await page.getByRole('button',{name:/^Open Operator AI/}).click();await panel(page).getByRole('textbox',{name:'Question'}).waitFor();return panel(page);};
    /** Until the answer is complete. */
    const answered=(root:any)=>root.getByRole('textbox',{name:'Question'}).waitFor({timeout:30000});
    const ask=async(root:any,words:string,mode:'act'|'explain'='act')=>{
      await work.rest(tour);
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
    /** Nothing is wider than the screen, hidden behind the panel for good, or out of reach. */
    async function layouts(){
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
        await panel(page).locator('.assistant-proposal').first().waitFor();
        await check('panel');
        await page.keyboard.press('Escape');
        await page.goto(built.portal+'/operator');
        await page.locator('.assistant-proposal').first().waitFor();
        await check('operator');
        await page.context().close();
      }));
      pass('Button, panel and full page fit on five screens from 390 to 5120 points');
    }
    for(const [name,story] of Object.entries(stories))if(!only.length||only.includes(name))await story(work);
    assert.deepEqual(errors,[],'no page may break');
    assert.deepEqual(work.reports.filter((event:any)=>/broken|failed/.test(event.event)),[]);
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
