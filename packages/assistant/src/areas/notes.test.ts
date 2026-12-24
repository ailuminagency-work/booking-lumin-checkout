import {beforeEach,describe,expect,it} from 'vitest';
import {ASSISTANT_LIMITS} from '@lumin/contracts';
import {realView} from '../state';
import {PracticeBusiness} from '../testing/business';
import {hiddenValues} from '../testing/cards';
import {PracticeConversation} from '../testing/conversation';
import {notes} from './notes';

let business:PracticeBusiness,talk:PracticeConversation;
beforeEach(()=>{
  business=new PracticeBusiness('HOUSEKEEPING');
  talk=new PracticeConversation(business,[notes]);
});
const remember=(title:string,text:string,note_id?:string)=>talk.use('propose_note',{title,text,...(note_id?{note_id}:{})});
const read=(ids?:string[])=>talk.use('read_notes',ids?{ids}:{});

describe('reading the notes',()=>{
  it('takes one look when there are only a few short ones',async()=>{
    expect((await read()).notes).toEqual([]);
    await remember('Parking','Behind the shop.');
    await remember('Keys','In the office.');
    expect((await read()).notes).toEqual([]);
    await talk.approveAll();
    expect((await read()).notes).toEqual([{id:expect.any(String),title:'Parking',text:'Behind the shop.'},
      {id:expect.any(String),title:'Keys',text:'In the office.'}]);
  });
  it('begins with the titles when there is a lot to read',async()=>{
    for(const title of ['One','Two','Three'])await remember(title,title.repeat(500));
    await talk.approveAll();
    const {notes:titles}=await read(),gone='d0000000-0000-4000-8000-000000000009';
    expect(titles).toEqual(['One','Two','Three'].map(title=>({id:expect.any(String),title})));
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
    for(const n of [2,3])expect(await talk.approve(n)).toMatchObject({outcome:'stale'});
    expect(business.state.notes[0]!.body).toBe('Edited by the owner.');
    await talk.use('propose_note_removal',{note_id:id});
    await talk.approveAll();
    expect(business.state.notes).toEqual([]);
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
