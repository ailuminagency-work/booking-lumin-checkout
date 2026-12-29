// More stories for scripts/assistant-acceptance.mts: what an owner does with a business that exists, in the built Portal on a disposable database.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {say,use,type Built,type Owner,type Workspace} from './assistant-harness.mts';

export interface Tools {
  work:Workspace;built:Built;viewports:readonly (readonly [number,number])[];pass(message:string):void;
  open(owner:Owner,viewport?:readonly [number,number],over?:object):Promise<any>;openPanel(page:any):Promise<any>;answered(root:any):Promise<void>;
  ask(root:any,words:string,mode:'act'|'explain',owner:Owner):Promise<void>;
  /** One question that prepares all of this, approved with one button. */
  carryOut(page:any,owner:Owner,words:string,calls:[name:string,input:object,ref?:string][]):Promise<void>;
}
export const DAYS=['monday','tuesday','wednesday','thursday','friday','saturday','sunday'],daily=(hours:string)=>Object.fromEntries(DAYS.map(day=>[day,hours]));

export function scenarios({work,built,viewports,pass,open,openPanel,answered,ask,carryOut}:Tools){
  const stock=(owner:Owner)=>work.areas.inventory!.read(owner.actor,owner.tenant),list=async(owner:Owner)=>(await stock(owner)).services;
  /** What the assistant hears between its answers. */
  const listen=()=>{const heard:string[]=[];return {heard,then:(answer:unknown)=>async(request:any)=>{heard.push(JSON.stringify(request.messages.at(-1)));return answer as any;}};};
  const approve=async(root:any,twice=false)=>{
    const button=root.getByRole('button',{name:'Approve',exact:true}),sure=root.getByRole('button',{name:'Confirm approval'});
    await button.waitFor();
    await button[twice?'dblclick':'click']();
    if(await sure.isVisible().catch(()=>false))await sure.click();
  };

  /** Scenario B: a change stays one service with everything that was not meant. What is asked for twice is there once, and a copy is made on purpose. */
  async function edit(){
    const owner=await work.signUp('HOUSEKEEPING','Harbour Cleaning'),page=await open(owner);
    await carryOut(page,owner,'We clean homes for 120 dollars in two hours, the oven is 25 more. We are two teams and work from eight to six.',[
      ['propose_new_services',{services:[{name:'Standard clean',price:'120',duration_minutes:120,tax_percent:'7.25',description:'Two people',extras:[{name:'Oven',price:'25'},{name:'Inside windows',price:'30'}],
        questions:[{text:'How many bedrooms?',kind:'choose_one',choices:[{label:'Up to 2'},{label:'3 or more',extra_price:'40'}]}]}],jobs_at_the_same_time:2},'clean'],
      ['propose_hours',{for:'business',days:daily('08:00-18:00')}],['propose_hours',{for:'services',service_ids:['ref:clean'],notice:'2 hours',book_ahead_days:60,start_every_minutes:60}],
      ['propose_booking_form',{service_ids:['ref:clean'],publish:true}]]);
    const [before]=await list(owner),id=before!.id,around=async()=>{
      const [{schedules,blocks},{draft}]=await Promise.all([work.areas.calendar!.read(owner.actor,owner.tenant,null,1),work.areas.journey!.read(owner.actor,owner.tenant,id)]);
      return {schedules,blocks,draft};
    },was=await around(),root=await openPanel(page),first=listen();
    work.script.push(first.then(use('get_catalog',{ids:[id]})),first.then(use('propose_service_changes',{changes:[{service_id:id,price:'135',change_extras:[{name:'Oven',new_name:'Oven inside'}],add_extras:[{name:'Fridge',price:'15'}]}]})),
      first.then(say('The change waits for you.')));
    await ask(root,'Make it 135 dollars, call the oven "Oven inside" and add the fridge for 15','act',owner);
    await root.getByText('The change waits for you.').waitFor();
    assert.deepEqual(await list(owner),[before],'nothing before the approval');
    // Pressed twice, like people do.
    await approve(root,true);
    const link=root.getByRole('region',{name:'Result'}).last().getByRole('link',{name:/^Service/});
    await link.waitFor();
    const [oven,windows]=before!.addons,after={...before!,price:13500,addons:[{...oven!,name:'Oven inside'},windows!,{id:'fridge',name:'Fridge',price:1500}]};
    assert.deepEqual([await list(owner),await around()],[[after],was]);
    const form=await work.areas.journey!.read(owner.actor,owner.tenant,id);
    assert.deepEqual([form.versions.length,form.publishedIssues],[2,[]],'and the form is online with the new price');
    await link.click();
    await page.waitForURL('**/services/'+id);
    for(const again of [false,true]){
      if(again)await page.reload();
      await page.getByText('$135.00').first().waitFor();
      await page.getByText('Oven inside').first().waitFor();
    }
    pass('A change keeps the service with its id, tax, questions, hours and form. Only what was asked for is different, also after a double click and a reload');

    const chat=page.getByRole('dialog',{name:'Operator AI'}),second=listen(),again={name:'Standard cleaning',price:'120',duration_minutes:120};
    work.script.push(second.then(use('propose_new_services',{services:[again]})),second.then(say('You already have this one, so I left it out.')));
    await ask(chat,'Add our standard cleaning for 120 dollars','act',owner);
    await chat.getByText('You already have this one, so I left it out.').waitFor();
    assert.ok(second.heard[1]!.includes('looks like')&&second.heard[1]!.includes('is already there with the id '+id),second.heard[1]);
    assert.deepEqual(await list(owner),[after]);
    pass('What is there already is not added again, even when it is written differently, and the assistant learns which service it is');

    work.script.push(use('propose_new_services',{services:[{name:'Office clean',copy_of:id,price:'180'}]}),say('A copy waits for you.'));
    await ask(chat,'Make a copy for offices for 180 dollars','act',owner);
    await chat.getByText('A copy waits for you.').waitFor();
    await chat.getByText('"Office clean" is a copy of "Standard clean". "Standard clean" stays as it is.').waitFor();
    await approve(chat);
    await chat.getByRole('region',{name:'Result'}).last().getByRole('link',{name:/^Service/}).waitFor();
    const [same,copy]=await list(owner);
    assert.deepEqual([same,{...copy,id}],[after,{...after,name:'Office clean',price:18000}]);
    assert.notEqual(copy!.id,id);
    pass('A copy on purpose is a second service with everything the first one has');

    // The owner adds it in the Portal while the card waits.
    work.script.push(use('propose_new_services',{services:[{name:'Window clean',price:'60',duration_minutes:60}]}),say('It waits for you.'));
    await ask(chat,'Add a window clean for 60 dollars, one hour','act',owner);
    await chat.getByText('It waits for you.').waitFor();
    const {revision}=await stock(owner),{id:_,...rest}=copy!;
    await work.areas.inventory!.write(owner.actor,owner.tenant,{action:'service',revision,idempotencyKey:randomUUID(),service:{...rest,id:null,name:'Window Cleaning',price:6500,active:false}});
    await approve(chat);
    await chat.getByText('There is a service like this now that was not there when the proposal was written.').first().waitFor();
    assert.deepEqual((await list(owner)).map(item=>item.name),['Standard clean','Office clean','Window Cleaning']);
    pass('A service that the owner has added by hand meanwhile is not added a second time, and the card says why');
    await answered(chat);
    await page.context().close();
  }

  /** The panel and the page in daily use: a long conversation, an answer that is being written, the keyboard alone, and one page after the other. */
  async function comfort(){
    const owner=await work.signUp('TOURS_EXPERIENCES','Quiet Bay'),words='The boat leaves at nine and comes back at noon. Guests bring a towel, sun cream and something to drink. ',conversationId=randomUUID();
    for(let n=1;n<=14;n++){
      await work.rest(owner);
      work.script.push(...(n%2?[use('propose_note',{title:'Note '+n,text:words}),say(words.repeat(3))]:[say(words.repeat(4))]));
      const {turn}=await work.service.start(owner.actor,owner.tenant,{conversationId,turnId:randomUUID(),mode:'act',input:{kind:'message',text:'Question '+n}});
      await work.service.follow(owner.actor,owner.tenant,turn.id,()=>undefined,new AbortController().signal);
    }
    /** What the owner can see of something without moving the page. */
    const seen=(target:any)=>target.evaluate((node:Element)=>{const {top,bottom}=node.getBoundingClientRect();return top>=0&&bottom<=innerHeight;}),field=(root:any)=>root.getByRole('textbox',{name:'Question'});
    const settled=(page:any)=>page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>requestAnimationFrame(done)))));
    await Promise.all(viewports.map(async viewport=>{
      const page=await open(owner,viewport),name=viewport.join('x'),views=page.getByRole('navigation',{name:'Assistant views'});
      await page.goto(built.portal+'/operator');
      await field(page).waitFor();await settled(page);
      assert.ok(await seen(field(page)),'the question field is in sight at '+name);
      const widest=await page.evaluate(()=>Math.max(...[...document.querySelectorAll('.assistant-talk article:not(.assistant-proposal) p')].map(node=>node.getBoundingClientRect().width)));
      assert.ok(widest<=900,'lines that can be read at '+name+': '+widest);
      await views.getByRole('button',{name:'Settings'}).click();
      await page.getByRole('heading',{name:'Assistant settings'}).waitFor();await settled(page);
      assert.ok(await seen(page.getByRole('heading',{name:'Assistant settings'})),'the settings begin at their beginning at '+name);
      await views.getByRole('button',{name:'Conversations'}).click();await settled(page);
      assert.ok(await seen(field(page)),'and back at the newest words at '+name);
      await page.goto(built.portal+'/services');
      const root=await openPanel(page);await settled(page);
      assert.ok(await seen(field(root)),'also in the panel at '+name);
      await page.context().close();
    }));
    pass('A long conversation opens at its newest words with the question field in sight, on the full page and in the panel, on every screen');

    const page=await open(owner,[1440,900]),asked:string[]=[],usual=work.model.reply,plan:typeof usual[]=[];
    page.on('request',(request:any)=>{const {pathname}=new URL(request.url());if(pathname.startsWith('/api/assistant'))asked.push(request.method()+' '+pathname);});
    work.model.reply=(request,listener,signal)=>(plan.shift()??usual).call(work.model,request,listener,signal);
    /** An answer in small pieces, as a real AI sends it. */
    const pieces=(text:string,pause:number):typeof usual=>async(_request,listener,signal)=>{
      listener.block('text');
      for(const part of text.match(/[\s\S]{1,15}/g)!){listener.text(part);await new Promise(done=>setTimeout(done,pause));signal.throwIfAborted();}
      return {content:[{type:'text',text}],stop:'done',usage:{input:10,output:5,cacheRead:0,cacheWrite:0,units:35},contextTokens:1000};
    };
    await page.goto(built.portal+'/services');
    const root=await openPanel(page),told=root.locator('p[aria-live=polite]'),box=()=>root.evaluate((node:Element)=>({at:node.scrollTop,left:node.scrollHeight-node.scrollTop-node.clientHeight}));
    // As text, because the loader of this file would add a helper to a function with a name.
    await page.evaluate('window.gaps=[];let last=performance.now();requestAnimationFrame(function next(now){window.gaps.push(now-last);last=now;requestAnimationFrame(next);})');
    plan.push(pieces(words.repeat(30),15));
    await ask(root,'Tell me everything','explain',owner);
    await root.getByRole('button',{name:'Stop',exact:true}).waitFor();
    assert.equal(await told.innerText(),'The assistant answers …');
    await page.waitForTimeout(700);
    const {left}=await box();
    assert.ok(left<48,'the newest words stay in sight: '+left);
    await answered(root);
    assert.equal(await told.innerText(),'The answer is there. 7 proposals wait for your decision.');
    const slowest=await page.evaluate(()=>Math.max(...(window as any).gaps));
    assert.ok(slowest<600,'the page never stands still: '+slowest);

    // A card in an answer that goes on: its beginning stays in sight, and whoever goes down to its buttons is not pulled back up.
    work.script.push(use('propose_note',{title:'Long card',text:words.repeat(16)},'I look.'));
    plan.push(usual,pieces(words.repeat(6),60));
    await ask(root,'Remember all this','act',owner);
    const card=root.locator('.assistant-proposal').filter({hasText:'Long card'});
    await card.waitFor();await page.waitForTimeout(400);
    assert.ok(await card.getByRole('heading').first().evaluate((node:Element)=>node.getBoundingClientRect().top>=node.closest('.assistant-panel')!.querySelector('.assistant-bar')!.getBoundingClientRect().bottom),'the title of the card is not covered');
    await root.locator('article > .assistant-steps li').first().waitFor();
    await root.evaluate((node:Element)=>{node.scrollTop=node.scrollHeight;});
    const down=(await box()).at;
    await page.waitForTimeout(900);
    assert.ok((await box()).at>=down,'nobody is moved back up');
    await answered(root);
    await root.locator('.assistant-work summary',{hasText:'1 step'}).last().click();
    await root.getByText('Drafting a note',{exact:false}).last().waitFor();
    pass('An answer is written smoothly with the newest words in sight, a card keeps its beginning, and the steps are folded up below the answer');

    // One page after the other.
    asked.length=0;
    for(const link of ['Calendar','Bookings','Customers','Payments','Booking Journey','Settings','Services']){
      await page.getByRole('link',{name:link,exact:true}).first().click();
      await page.waitForTimeout(150);
    }
    await root.getByText('Knows this page: Services').waitFor();
    assert.deepEqual(asked,[],'the assistant asks for nothing again');
    assert.equal(await page.locator('.owner-assistant').count(),1);
    pass('Seven pages later it is the same panel with the same conversation, without one more request');

    // Softly, by its own buttons only.
    const moves=()=>page.evaluate(()=>document.getAnimations().filter(item=>(item.effect as KeyframeEffect)?.target===document.querySelector('.assistant-panel')).length);
    await root.getByRole('button',{name:'Close Operator AI'}).click();
    assert.ok(await moves()>0,'it goes softly');
    await root.waitFor({state:'hidden'});
    await page.getByRole('button',{name:/^Open Operator AI/}).click();
    assert.ok(await moves()>0,'and comes softly');
    await page.keyboard.press('Escape');
    await root.waitFor({state:'hidden'});
    await page.getByRole('link',{name:'Operator AI',exact:true}).click();
    await field(page).waitFor();
    await page.getByRole('link',{name:'Services',exact:true}).first().click();
    await page.waitForURL('**/services');
    assert.equal(await page.locator('.assistant-panel').evaluate((node:Element)=>getComputedStyle(node).display),'none','no trace of it after leaving the full page');
    await page.emulateMedia({reducedMotion:'reduce'});
    await page.getByRole('button',{name:/^Open Operator AI/}).click();
    assert.equal(await moves(),0,'and at once for whoever wants no movement');
    await page.keyboard.press('Escape');
    await root.waitFor({state:'hidden'});

    // The keyboard alone, from the page to an approved change and back.
    const at=()=>page.evaluate(()=>{
      const node=document.activeElement as HTMLElement,{left,top,width,height}=node.getBoundingClientRect(),above=document.elementFromPoint(left+width/2,top+Math.min(height/2,20));
      return {name:(node.getAttribute('aria-label')??(node as HTMLInputElement).labels?.[0]?.textContent??node.textContent??'').trim().slice(0,60),free:!!above&&(node.contains(above)||above.contains(node))};
    });
    const tabTo=async(name:RegExp,key='Tab')=>{
      for(let n=0;n<80;n++){
        await page.keyboard.press(key);
        const now=await at();
        if(!now.name)continue;
        assert.ok(now.free,'nothing covers "'+now.name+'" when it has the focus');
        if(name.test(now.name))return;
      }
      assert.fail('the keyboard does not reach '+name);
    };
    await page.reload();
    await page.getByRole('button',{name:/^Open Operator AI/}).waitFor();
    await tabTo(/^Open Operator AI/);
    await page.keyboard.press('Enter');
    await field(root).waitFor();
    await page.waitForFunction(()=>document.activeElement?.tagName==='TEXTAREA');
    await tabTo(/^Mode/,'Shift+Tab');
    await page.keyboard.press('ArrowDown');
    await tabTo(/^Question/);
    await page.keyboard.type('Remember the key');
    await work.rest(owner);
    work.script.push(use('propose_note',{title:'Spare key',text:'Under the pot'}),say('It waits for you.'));
    await tabTo(/^Send/);
    await page.keyboard.press('Enter');
    await root.getByText('It waits for you.').waitFor();
    await answered(root);
    const key=root.locator('.assistant-proposal').filter({hasText:'Spare key'});
    await tabTo(/^#\d+ .*Spare key|^Approve/,'Shift+Tab');
    for(let n=0;n<6&&!(await key.getByRole('button',{name:'Approve',exact:true}).evaluate((node:Element)=>node===document.activeElement));n++)await page.keyboard.press('Shift+Tab');
    assert.ok(await key.getByRole('button',{name:'Approve',exact:true}).evaluate((node:Element)=>node===document.activeElement));
    await page.keyboard.press('Enter');
    await key.and(root.locator('[data-state=applied]')).waitFor();
    assert.ok(await root.evaluate((node:Element)=>node.contains(document.activeElement)),'the focus stays in the panel');
    await page.keyboard.press('Escape');
    // In the next frame, because the button has to be there first.
    await page.waitForFunction(()=>document.activeElement?.matches('.assistant-launcher'));
    assert.equal(await root.isVisible(),false);
    pass('The keyboard alone is enough: open, choose, ask, approve and close, and nothing is ever covered');
    work.model.reply=usual;
    await page.context().close();

    // Upright, on its side, and a tablet on its side.
    await Promise.all(([[390,844],[568,320],[740,360],[932,430],[1133,744]] as const).map(async screen=>{
      const phone=await open(owner,screen,{hasTouch:true,isMobile:true}),name=screen.join('x');
      await phone.goto(built.portal+'/services');
      const root=await openPanel(phone);
      assert.deepEqual(await phone.locator('.owner-assistant form :is(textarea,select)').evaluateAll((all:Element[])=>[...new Set(all.map(node=>getComputedStyle(node).fontSize))]),['16px'],'large enough that a phone does not enlarge the page at '+name);
      // The panel leaves the menu button of the Portal free, and the menu opens above it. Closed again, it leaves all of the panel free.
      await phone.getByRole('button',{name:'Menu',exact:true}).tap();
      await phone.getByRole('navigation',{name:'Portal sections'}).getByRole('link',{name:'Calendar',exact:true}).tap();
      await phone.waitForURL('**/calendar');
      assert.ok(await root.isVisible(),'the assistant is still open at '+name);
      await phone.getByRole('button',{name:'Close Operator AI'}).tap();
      await phone.getByRole('button',{name:/^Open Operator AI/}).waitFor();
      await phone.context().close();
    }));
    pass('On phones, upright and on their side, and on a tablet the menu of the Portal can be used while the assistant is open');
  }
  return {edit,comfort};
}
