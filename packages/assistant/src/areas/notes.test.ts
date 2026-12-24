import {beforeEach,describe,expect,it} from 'vitest';
import {ASSISTANT_LIMITS} from '@lumin/contracts';
import {realView} from '../state';
import {PracticeBusiness} from '../testing/business';
import {hiddenValues} from '../testing/cards';
import {PracticeConversation} from '../testing/conversation';
import {general} from './general';
import {notes} from './notes';

let business:PracticeBusiness,talk:PracticeConversation;
beforeEach(()=>{
  business=new PracticeBusiness('HOUSEKEEPING');
  talk=new PracticeConversation(business,[notes]);
});
const remember=(title:string,text:string,note_id?:string)=>talk.use('propose_note',{title,text,...(note_id?{note_id}:{})});
const read=(ids?:string[])=>talk.use('read_notes',ids?{ids}:{});

describe('reading the notes',()=>{
  it('takes one look when there are only a few short ones, with the day of the last change in the clock of the business',async()=>{
    expect((await read()).notes).toEqual([]);
    await remember('Parking','Behind the shop.');
    await remember('Keys','In the office.');
    expect((await read()).notes).toEqual([]);
    await talk.approveAll();
    // Three hours after midnight in London it is still the day before in New York.
    business.state.notes[1]!.updatedAt='2026-12-21T03:00:00.000Z';
    expect((await read()).notes).toEqual([{id:expect.any(String),title:'Keys',changed:'2026-12-24',text:'In the office.'},
      {id:expect.any(String),title:'Parking',changed:'2026-12-20',text:'Behind the shop.'}]);
  });
  it('begins with the titles when there is a lot to read',async()=>{
    for(const title of ['One','Two','Three'])await remember(title,title.repeat(500));
    await talk.approveAll();
    const {notes:titles}=await read(),gone='d0000000-0000-4000-8000-000000000009';
    expect(titles).toEqual(['Three','Two','One'].map(title=>({id:expect.any(String),title,changed:'2026-12-24'})));
    expect(await read([titles[1].id,gone])).toEqual({failed:false,notes:[{...titles[1],text:'Two'.repeat(500)}],shown:1,total:1,missing:[gone]});
  });
});

describe('many notes',()=>{
  it('can still be read when their titles alone are more than one answer holds',async()=>{
    business.state.notes=Array.from({length:ASSISTANT_LIMITS.notes},(_,n)=>({id:'d0000000-0000-4000-8000-'+String(n).padStart(12,'0'),revision:1,
      title:('Note '+n+' ').padEnd(ASSISTANT_LIMITS.noteTitle,'x'),body:'Text '.repeat(20),source:'owner',updatedAt:business.now}));
    const seen:string[]=[];
    for(let cursor:string|undefined;;){
      const {notes:page,next,failed,total}=await talk.use('read_notes',cursor?{cursor}:{});
      expect([failed,total]).toEqual([false,ASSISTANT_LIMITS.notes]);
      seen.push(...page.map((note:{id:string})=>note.id));
      if(!(cursor=next))break;
    }
    expect(seen).toEqual(business.state.notes.map(note=>note.id));
  });
});

describe('a note',()=>{
  it('is changed or forgotten only while it still says what the card shows',async()=>{
    await remember('Parking','ref: 4711 is behind the shop.');
    await talk.approveAll();
    const [note]=business.state.notes,{id}=note!;
    await remember('Parking','In front of the shop.',id);
    await talk.use('propose_note_removal',{note_id:id});
    expect([2,3].map(n=>talk.proposal(n).card.steps[0]!.changes)).toEqual([[{field:'Text',before:'ref: 4711 is behind the shop.',after:'In front of the shop.'}],
      [{field:'Title',before:'Parking',after:null},{field:'Text',before:'In front of the shop.',after:null}]]);
    for(const n of [1,2])for(const step of talk.proposal(n).steps)expect(await hiddenValues(step,realView(business.port()),talk.kinds)).toEqual([]);
    business.state.notes=[{...note!,body:'Edited by the owner.'}];
    expect(await talk.approve(2)).toMatchObject({outcome:'stale'});
    // The card about forgetting it shows a text that never came to be.
    expect(talk.proposal(3).status).toBe('withdrawn');
    expect(business.state.notes[0]!.body).toBe('Edited by the owner.');
    await talk.use('propose_note_removal',{note_id:id});
    await talk.approveAll();
    expect(business.state.notes).toEqual([]);
  });
  it('is asked for a second time before it is forgotten, because its text cannot be brought back',async()=>{
    await remember('Parking','Behind the shop.');
    await talk.approveAll();
    await talk.use('propose_note_removal',{note_id:business.state.notes[0]!.id});
    expect([talk.proposal(1),talk.proposal(2)].map(({card})=>card.risk)).toEqual(['low','high']);
  });
  it('whose removal waits is not said to be gone: the refusal names that card and how to keep the note',async()=>{
    talk=new PracticeConversation(business,[notes,general]);
    await remember('Parking','Behind the shop.');
    await talk.approveAll();
    const {id}=business.state.notes[0]!,forget=()=>talk.use('propose_note_removal',{note_id:id}),change=()=>remember('Parking','In front of the shop.',id);
    await forget();
    for(const answer of [await change(),await forget()])expect(answer).toMatchObject({failed:true,
      error:'#2 removes this note and waits for the owner. If they want to keep it, take #2 back with withdraw_proposal first.'});
    await talk.use('withdraw_proposal',{number:2});
    expect((await change()).failed).toBe(false);
  });
  it('with the title of another one says so, and an exact copy is refused',async()=>{
    await remember('Parking','Behind the shop.');
    // As long as the first one only waits, nothing is noted yet.
    expect(await remember('Parking','Behind the shop.')).toMatchObject({failed:false,waiting:1});
    await talk.approveAll();
    const {id}=business.state.notes[0]!;
    expect((await remember('parking','In front of the shop.')).next).toContain('has the id '+id);
    expect(talk.proposal(2).card.warnings).toEqual(['Another note has the same title and stays as well: Behind the shop.']);
    await talk.approveAll();
    for(const text of ['Behind the shop.','In front of the shop.'])expect(await remember('Parking',text)).toMatchObject({failed:true,error:expect.stringMatching(/says exactly this/)});
    await remember('Parking','Next to the shop.',id);
    expect(talk.proposal(3).card.steps[0]!.changes).toEqual([{field:'Text',before:'Behind the shop.',after:'Next to the shop.'}]);
  });
  it('that cannot be saved is refused with the real reason',async()=>{
    for(const [title,text,reason] of [['Opening\nhours','Text',/title has to stand on one line/],['x'.repeat(ASSISTANT_LIMITS.noteTitle+1),'Text',/title of up to 120/],['Sound','Beep \u0007',/text has special characters/]] as const)
      expect(await remember(title,text)).toMatchObject({failed:true,error:expect.stringMatching(reason)});
  });
  it('is refused when nothing would change, when it does not exist, or when there is no room left',async()=>{
    business.state.notes=Array.from({length:ASSISTANT_LIMITS.notes},(_,n)=>
      ({id:'d0000000-0000-4000-8000-'+String(n).padStart(12,'0'),revision:1,title:'Note '+n,body:'Text',source:'owner',updatedAt:business.now}));
    const {id}=business.state.notes[0]!;
    const gone='d0000000-0000-4000-9000-000000000000';
    for(const [title,text,note_id] of [['One more','Text'],['Note 0','Text',id],['','Text',id],['Lost','Text',gone]] as [string,string,string?][])
      expect((await remember(title,text,note_id)).failed,title).toBe(true);
    expect(talk.proposals).toEqual([]);
  });
});
