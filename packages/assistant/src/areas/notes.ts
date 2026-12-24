import {z} from 'zod';
import {ASSISTANT_LIMITS,AssistantNote} from '@lumin/contracts';
import {describeChanges,same} from '../changes';
import {defineKind,type AreaModule} from '../kinds';
import {CURSOR,pageOf} from '../results';
import {cut} from '../text';
import {localDate} from '../time';
import {CannotPropose,defineTool,type ToolContext} from '../types';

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

/** Why there is no note with this id. One whose removal only waits is still there for the owner, and `read_notes` shows it. */
function noNote(wanted:string,waiting:ToolContext['waiting']):CannotPropose{
  const gone=waiting.find(({steps})=>steps.some(({kind,command})=>kind==='notes.delete'&&(command as z.output<typeof DeleteCommand>).id===wanted));
  return new CannotPropose(gone?'#'+gone.number+' removes this note and waits for the owner. If they want to keep it, take #'+gone.number+' back with withdraw_proposal first.'
    :'There is no note with this id. Read the notes first.');
}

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
        const whole=!!ids||all.reduce((sum,note)=>sum+note.body.length,0)<=AT_ONCE,zone=business.has('settings')?(await business.settings()).timezone:'UTC';
        const {rows,...counts}=pageOf(all.filter(note=>!ids||ids.includes(note.id)).map(({id:noteId,title:name,body:words,updatedAt})=>
          ({id:noteId,title:name,changed:localDate(updatedAt,zone),...(whole?{text:words}:{})})),{cursor:input.cursor,size:ASSISTANT_LIMITS.notes});
        return {kind:'result',data:{...(missing.length?{missing}:{}),notes:rows,...counts}};
      },
    }),
    defineTool({
      name:'propose_note',area:'notes',access:'propose',available:()=>true,
      description:'Proposes to remember something about the business, or to change a note. Use it when the owner says "remember", for a lasting fact '+
        'that has no field of its own, or for a caller who left no email address. Not for prices, hours, services or bookings, and never for passwords or card numbers.',
      input:z.strictObject({
        note_id:id.optional().describe('The note to change. Leave out for a new one.'),
        title:z.string().describe('A short title.'),text:z.string().describe('The whole text, also when only a part of it changes.'),
      }),
      label:()=>'Drafting a note',
      async run(input,{planned,business,waiting}){
        const text=NoteCommand.omit({id:true}).safeParse({title:input.title,body:input.text}),issue=text.error?.issues[0];
        if(!text.success)return {kind:'refused',message:issue?.code!=='custom'
          ?'A note needs a title of up to '+ASSISTANT_LIMITS.noteTitle+' and a text of up to '+ASSISTANT_LIMITS.noteBody+' characters.'
          :issue.path[0]==='title'?'The title has to stand on one line, without line breaks or special characters.':'The text has special characters that cannot be saved. Leave them out.'};
        const all=await planned.notes(),current=all.find(note=>note.id===input.note_id);
        if(input.note_id&&!current)throw noNote(input.note_id,waiting);
        if(current&&same({title:current.title,body:current.body},text.data))return {kind:'refused',message:'The note already says exactly this.'};
        const alike=all.filter(note=>note!==current&&note.title.toLowerCase()===text.data.title.toLowerCase()),other=alike.find(note=>note.body===text.data.body)??alike[0];
        // One that only waits is no reason to refuse. The owner still has to approve it.
        if(other?.body===text.data.body&&(await business.notes()).some(note=>note.id===other.id))return {kind:'refused',message:'There is already a note that says exactly this.'};
        return {kind:'proposal',draft:{
          area:'notes',title:(current?'Change the note "':'Remember "')+text.data.title+'"',risk:'low',
          steps:[{kind:'notes.save',command:{id:current?.id??null,...text.data}}],
          consequences:['Your assistant will use this in all conversations of this business. Every owner of the business can read it, customers cannot.'],
          ...(other?{warnings:['Another note has the same title and stays as well: '+cut(other.body,300)+(other.body.length>300?' …':'')]}:{}),
        },...(other?{next:'The other note with this title has the id '+other.id+'. If this one should take its place, take this proposal back and propose the change with note_id.'}:{})};
      },
    }),
    defineTool({
      name:'propose_note_removal',area:'notes',access:'propose',available:()=>true,
      description:'Proposes to delete a note that is wrong or no longer needed.',
      input:z.strictObject({note_id:id.describe('The note to delete, from read_notes.')}),
      label:()=>'Drafting the removal of a note',
      async run(input,{planned,waiting}){
        const note=(await planned.notes()).find(item=>item.id===input.note_id);
        if(!note)throw noNote(input.note_id,waiting);
        return {kind:'proposal',draft:{
          area:'notes',title:'Forget the note "'+note.title+'"',risk:'high',steps:[{kind:'notes.delete',command:{id:note.id}}],
          consequences:['Your assistant will no longer know this. The text cannot be brought back.'],
        }};
      },
    }),
  ],
};
