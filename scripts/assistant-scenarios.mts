// More stories for scripts/assistant-acceptance.mts: what an owner does with a business that exists, in the built Portal on a disposable database.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {say,use,type Built,type Owner,type Workspace} from './assistant-harness.mts';

export interface Tools {
  work:Workspace;built:Built;pass(message:string):void;
  open(owner:Owner,viewport?:readonly [number,number]):Promise<any>;openPanel(page:any):Promise<any>;answered(root:any):Promise<void>;
  ask(root:any,words:string,mode:'act'|'explain',owner:Owner):Promise<void>;
  /** One question that prepares all of this, approved with one button. */
  carryOut(page:any,owner:Owner,words:string,calls:[name:string,input:object,ref?:string][]):Promise<void>;
}
const DAYS=['monday','tuesday','wednesday','thursday','friday','saturday','sunday'],daily=(hours:string)=>Object.fromEntries(DAYS.map(day=>[day,hours]));

export function scenarios({work,pass,open,openPanel,answered,ask,carryOut}:Tools){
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
  return {edit};
}
