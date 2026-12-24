import {z} from 'zod';
import {ASSISTANT_LIMITS,AssistantNote} from '@lumin/contracts';
import {describeChanges,same} from '../changes';
import {defineKind,type AreaModule} from '../kinds';
import {CURSOR,pageOf} from '../results';
import {CannotPropose,defineTool} from '../types';

const {title,body}=AssistantNote.shape;
const id=z.guid();
const NoteCommand=z.strictObject({id:id.nullable(),title,body});
type NoteText={title:string;body:string};
/** Up to this many characters all notes are read at once. A second look-up for a few lines would only cost time. */
const AT_ONCE=4000;
const described=(note:NoteText|null)=>note&&([['Title',note.title],['Text',note.body]] as const);

const save=defineKind<z.output<typeof NoteCommand>,NoteText|null>({
  kind:'notes.save',area:'notes',object:'note',command:NoteCommand,
  creates:command=>command.id===null,
  writes:command=>command.id?['note:'+command.id]:[],
  async facts(view,command){
    const note=command.id===null?null:(await view.notes()).find(item=>item.id===command.id);
    return note?{title:note.title,body:note.body}:null;
  },
  show:(command,facts)=>({target:{id:command.id,name:command.title},changes:describeChanges(described(facts),described(command))}),
  async refusal(view,command){
    const notes=await view.notes();
    if(command.id!==null&&!notes.some(note=>note.id===command.id))return 'This note does not exist any more.';
    if(command.id===null&&notes.length>=ASSISTANT_LIMITS.notes)return 'All '+ASSISTANT_LIMITS.notes+' notes are in use. One has to go first.';
    return null;
  },
  project:{notes:(notes,command,created)=>command.id===null
    ?[...notes,{id:created,revision:1,title:command.title,body:command.body,source:'assistant',updatedAt:new Date(0).toISOString()}]
    :notes.map(note=>note.id===command.id?{...note,title:command.title,body:command.body}:note)},
  async apply({port,view,command,key}){
    const current=(await view.notes()).find(note=>note.id===command.id);
    const saved=await port.notes.save({id:command.id??key,revision:current?.revision??0,title:command.title,body:command.body});
    return {object:{type:'note',id:saved.id,name:saved.title},lines:['Saved the note "'+saved.title+'".']};
  },
});

const DeleteCommand=z.strictObject({id});
const remove=defineKind<z.output<typeof DeleteCommand>,NoteText|null>({
  kind:'notes.delete',area:'notes',object:'note',command:DeleteCommand,
  writes:command=>['note:'+command.id],
  async facts(view,command){
    const note=(await view.notes()).find(item=>item.id===command.id);
    return note?{title:note.title,body:note.body}:null;
  },
  show:(command,facts)=>({target:{id:command.id,name:facts!.title},changes:describeChanges(described(facts),null)}),
  refusal:async(view,command)=>(await view.notes()).some(note=>note.id===command.id)?null:'This note does not exist any more.',
  project:{notes:(notes,command)=>notes.filter(note=>note.id!==command.id)},
  async apply({port,view,command}){
    const note=(await view.notes()).find(item=>item.id===command.id)!;
    await port.notes.remove({id:note.id,revision:note.revision});
    return {object:null,lines:['Deleted the note "'+note.title+'".']};
  },
});

export const notes:AreaModule={
  kinds:[save,remove],
  tools:[
    defineTool({
      name:'read_notes',area:'notes',access:'read',available:()=>true,
      description:'Reads what the owner asked you to remember about this business, for example parking or a dress code. '+
        'Without ids it returns all notes, or only the titles if that is a lot. Look here before you say that you do not know something.',
      input:z.strictObject({ids:z.array(id).min(1).max(10).optional().describe('Notes to read in full, if you only got titles.'),cursor:CURSOR}),
      label:()=>'Reading the notes',
      async run(input,{business}){
        const all=await business.notes(),{ids}=input,missing=ids?.filter(wanted=>!all.some(note=>note.id===wanted))??[];
        const whole=!!ids||all.reduce((sum,note)=>sum+note.body.length,0)<=AT_ONCE;
        const {rows,...counts}=pageOf(all.filter(note=>!ids||ids.includes(note.id)).map(({id:noteId,title:name,body:words})=>({id:noteId,title:name,...(whole?{text:words}:{})})),
          {cursor:input.cursor,size:ASSISTANT_LIMITS.notes});
        return {kind:'result',data:{...(missing.length?{missing}:{}),notes:rows,...counts}};
      },
    }),
    defineTool({
      name:'propose_note',area:'notes',access:'propose',available:()=>true,
      description:'Proposes to remember something about the business, or to change a note. Use it when the owner says "remember" or tells you a lasting fact '+
        'that has no field of its own. Not for prices, hours, services or bookings, which belong in their own place, and never for passwords or card numbers.',
      input:z.strictObject({
        note_id:id.optional().describe('The note to change. Leave out for a new one.'),
        title:z.string().describe('A short title.'),text:z.string().describe('The whole text, also when only a part of it changes.'),
      }),
      label:()=>'Drafting a note',
      async run(input,{planned}){
        const text=NoteCommand.omit({id:true}).safeParse({title:input.title,body:input.text});
        if(!text.success)return {kind:'refused',message:'A note needs a title of up to '+ASSISTANT_LIMITS.noteTitle+' and a text of up to '+ASSISTANT_LIMITS.noteBody+' characters.'};
        const current=(await planned.notes()).find(note=>note.id===input.note_id);
        if(input.note_id&&!current)throw new CannotPropose('There is no note with this id. Read the notes first.');
        if(current&&same({title:current.title,body:current.body},text.data))return {kind:'refused',message:'The note already says exactly this.'};
        return {kind:'proposal',draft:{
          area:'notes',title:(current?'Change the note "':'Remember "')+text.data.title+'"',risk:'low',
          steps:[{kind:'notes.save',command:{id:current?.id??null,...text.data}}],
          consequences:['Your assistant will use this in all conversations of this business.'],
        }};
      },
    }),
    defineTool({
      name:'propose_note_removal',area:'notes',access:'propose',available:()=>true,
      description:'Proposes to delete a note that is wrong or no longer needed.',
      input:z.strictObject({note_id:id.describe('The note to delete, from read_notes.')}),
      label:()=>'Drafting the removal of a note',
      async run(input,{planned}){
        const note=(await planned.notes()).find(item=>item.id===input.note_id);
        if(!note)throw new CannotPropose('There is no note with this id. Read the notes first.');
        return {kind:'proposal',draft:{
          area:'notes',title:'Forget the note "'+note.title+'"',risk:'low',steps:[{kind:'notes.delete',command:{id:note.id}}],
          consequences:['Your assistant will no longer know this. The text cannot be brought back.'],
        }};
      },
    }),
  ],
};
