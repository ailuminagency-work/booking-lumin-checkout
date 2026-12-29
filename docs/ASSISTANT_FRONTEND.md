# Connecting a front end to the assistant

Every business account has one assistant. The backend is finished: it holds the conversation, looks things up, prepares changes as **proposals** (cards), carries out what the owner approves and sends messages. The front end shows what the backend sends and passes on four things: a question, Stop, Approve and Reject.

Do not build any of this in the front end: prompts, model calls, retries of a question, merging of events, rules about what may be approved, or texts for cards and errors. If a rule seems to be missing, it belongs in the backend or in the client.

## What the Portal has

One assistant, mounted once by `ConnectedPortal`, for the owner of the selected business after the first affirmative answer of `client.assistant.overview`. Without that there is no button, no menu entry and no page.

| Component in `apps/portal/src/connected` | What it does |
|---|---|
| `AssistantDock` | Keeps the assistant mounted while the owner moves through the Portal. On `/operator` it is the page, on every other page a button and a panel. So a conversation, an answer that is being written and unsent words survive every change of page, and there is never a second client. It is loaded when it is opened for the first time and asks the server for nothing before. |
| `ConnectedAssistant` | The conversation and everything around it. `compact` is the panel: the conversation and what waits. The lists, settings, notes and sent messages are on the full page. |
| `AssistantChat`, `AssistantProposalCard`, `AssistantTools` | One conversation, one card with its result, the other views |
| `assistant-place.ts` | Turns the address of a page into `place`: the part of the product and the id of the open record. A page on which something is chosen without its address changing says so with `useChosen(type, id)`, as Availability and the Media library do |

Rules for the panel:

- **The page is a hint.** `place` goes with a question only when the server has answered `client.assistant.capabilities`, because an older server refuses a question with a field it does not know. The owner sees "Knows this page" and can leave it out. The server looks the record up itself and forgets an id that is not there. Never send a name, a text or anything else from a page.
- **Nothing happens by itself.** A suggested question is only written into the field. A page is read again only when the owner presses "Show the change", because what was typed there would be lost.
- **The booking form editor asks a small question of its own** (`client.assistant.arrange`), outside every conversation. `ConnectedPortal` offers it through `ArrangementAssistant` only while the overview says `ready`. `assistedArrangement` in the workflow package makes the question and checks the answer, and `JourneyArranger` applies it to the draft only. Without an answer the owner can go on with the fixed patterns, and a scripted answer is called one.
- **Pictures are shown by the Portal, never by the assistant.** A step with `picture` names private pictures of the media library by their id. `AssistantPictures` opens them with the owner's own session and also saves a new one from the composer. Neither the assistant's server nor the AI provider ever gets what a picture shows, only the description. A picture that cannot be opened is said so on the card, next to its name.
- **Files are read here, not on the server.** `catalog-files.ts` turns them into text that the owner sees and can shorten, and `AssistantFiles` sends one part with each question (`catalogSource`: up to 4,000 characters or one picture, as before). The next part follows by itself while the answers end without a question or a problem, and after 12 parts only when the owner presses again. A part goes along with the answer to a question about it. What is chosen, corrected or attached, and a picture that is not saved yet, belongs to the page and not to a conversation (`useAtHand`), so it is still there after "New conversation"; there nothing follows by itself before the owner says so. After a reload only the names of the files, a fingerprint, which pieces were read and in which answer are known (`…:files` in the session storage), so the owner chooses the same files again; one that is missing is named and comes back at the end, and what was read of the others stays known until then. Files that were attached and never sent leave nothing behind. An answer that was still being written then counts as soon as it is there, in whichever conversation it is; until that is known no other file can be added, and the page leads to that conversation. A question of the assistant is remembered as well, so the answer to it goes with its part only and the other parts keep the owner's first words, also after a refusal. While the owner is writing in the form, the next part waits for what they send or for a press, because the fields go away while an answer is written. Lines that no card names are listed by a script at the end (`left-out-lines.ts`), also when the last part has filled the conversation: then they are asked about in a new one. "Ask about these lines" puts as many whole ones as fit into the question, each behind "> " (`askAboutLines`). This browser tab then keeps them like any unsent words, but they never count as the owner's: the server compares the new cards with them. The name of a file is never sent.
- **A look is drawn by the booking form's own preview.** A step with `look` has two saved designs. `AssistantLookPreview` draws them with `V5Preview` and an example service, before or after, on five screens and in three widths, starting where the difference can be seen. It is inert and hidden from screen readers, because the rows of the card already name every change. The styles of the panel must not reach into `.v5-appearance`: `scripts/assistant-acceptance.mts … handoff` compares the drawing with the Booking Form page.
- **A new page** needs an entry in `assistant-place.ts` (and `useChosen` for a choice that is not in its address) and, if it is a new part of the product, in `packages/assistant/src/capabilities.ts`.
- A connection that breaks later leaves the conversation open and offers to load again. Lost access closes it.

## Three ways to run it

| | How | What you see |
|---|---|---|
| **Sample data** | `createAssistantFixture('conversation')` and its business `FIXTURE_TENANT`, both from `@lumin/runtime-client/src/assistant-fixture`. Only in tests and previews. | Every state of the screen, also the rare ones, see the list at the end. It is the real client, played from a recording. |
| **Demo server** | `npm run assistant:demo`, no database and no keys. Port taken? `PORT=8788 npm run assistant:demo`. Then `createAssistantClient('http://localhost:8787',fetch,()=>({token:'booking-lumin-demo',generation:0}),()=>{})` from `@lumin/runtime-client`. | The real engine, tools, cards and approvals on fourteen made-up businesses in memory. `http://localhost:8787` lists their ids and what you can ask. Every other id is refused with 403, like on the server. With an AI key it answers everything. Front ends on the usual local ports are allowed, others with `ASSISTANT_DEMO_ORIGIN`. |
| **Staging** | A signed-in owner and an API with `BOOKING_LUMIN_ASSISTANT=1`. In the Portal the client is already there as `client.assistant`. | The real thing |

All three speak the same contract, `packages/contracts/src/assistant.ts`, through the same client, `packages/runtime-client/src/assistant.ts`.

## The smallest screen that works

Copy it and change the look. It survives a lost connection, a new conversation during an answer, a question from another window, a reload, the end of the sign-in and React strict mode. Give it a `key`, `<Chat key={tenant+chosen} … />`, and `chosen` a new value for every press on "New conversation". Then nothing of the last one is left. The page opens the first conversation of the list, so show `Chat` only when the list has loaded.

```tsx
import {useEffect,useRef,useState} from 'react';
import {assistantReplyBlocks,type AssistantDecision,type AssistantProposal,type AssistantReplySpan,type AssistantTurn,type AssistantTurnInput} from '@lumin/contracts';
import {mergeById,type AssistantClient,type AssistantError,type AssistantQuestion,type FollowOptions,type LiveTurn} from '@lumin/runtime-client';

/** What was typed and is not sent yet. The next page begins with it, also after a new sign-in. */
const kept=(tenant:string)=>{try{return sessionStorage.getItem('assistant-text:'+tenant)??'';}catch{return '';}};
const keep=(tenant:string,text:string)=>{try{sessionStorage.setItem('assistant-text:'+tenant,text);}catch{/* Not every browser allows it. */}};

/** One conversation, or a new one without `id`. `changed`: load the overview and the list of conversations again. */
export function Chat({assistant,tenant,id,changed}:{assistant:AssistantClient;tenant:string;id?:string;changed:()=>void}){
  const [turns,setTurns]=useState<AssistantTurn[]>([]),[cards,setCards]=useState<AssistantProposal[]>([]),[link,setLink]=useState<LiveTurn['link']|null>(null);
  const [text,setText]=useState(()=>kept(tenant)),[said,setSaid]=useState<string>(),[error,setError]=useState<AssistantError|null>(null);
  const [lost,setLost]=useState<AssistantQuestion|null>(null),[deciding,setDeciding]=useState(false),[full,setFull]=useState(false),page=useRef(new AbortController());
  const last=turns.at(-1),running=last?.status==='running',conversationId=last?.conversationId??id,waiting=cards.filter(({status})=>status==='waiting').length;
  const onChange=(live:LiveTurn)=>{setTurns(old=>mergeById(old,[live.turn]));setCards(old=>mergeById(old,live.proposals));setLink(live.link);setFull(live.conversation.state==='full');};
  const write=(words:string)=>{setText(words);keep(tenant,words);};
  const onDecision=({proposal,others}:AssistantDecision)=>setCards(old=>mergeById(old,[proposal,...others]));

  /** Shows an answer until it ends, one way or the other. */
  async function follow(work:(options:Required<FollowOptions>)=>Promise<unknown>){
    const {signal}=page.current;
    setError(null);setSaid(undefined);
    const problem=await work({onChange,signal}).then(()=>null,error=>error as AssistantError),question=problem?.question,asked=question?.input.kind==='message'?question.input.text:'';
    changed();
    // The page was left meanwhile, and something else may have been typed since.
    if(signal.aborted){if(asked)keep(tenant,[asked,kept(tenant)].filter(Boolean).join('\n'));return;}
    setLink(null);setError(problem);
    if(!question)return;
    if(problem!.kind==='unknown'){if(asked)keep(tenant,asked);return setLost(question);}
    // It was refused, so it is not in the conversation, and its text goes back into the field.
    setTurns(old=>old.filter(turn=>turn.id!==question.turnId));
    if(asked)write(asked);
  }
  /** Continue sends no text, so what is in the field stays there. */
  const send=(question:AssistantQuestion)=>{if(question.input.kind==='message')write('');setLost(null);void follow(options=>assistant.send(tenant,question,options));};
  const ask=(input:AssistantTurnInput)=>send({mode:'act',input,conversationId});
  function load(){
    page.current.abort();page.current=new AbortController();
    if(conversationId)void follow(async options=>{
      setLink('reconnecting');
      // A first question that has not arrived leaves no conversation behind.
      const found=await assistant.conversation(tenant,conversationId).catch((error:AssistantError)=>{if(id||error.reason!=='NOT_FOUND')throw error;return null;});
      if(options.signal.aborted)return;
      const turns=found?.turns??[],open=turns.find(turn=>turn.status==='running');
      setTurns(turns);setCards(found?.proposals??[]);setFull(found?.conversation.state==='full');setLost(null);
      // What nobody was sure about: either it has arrived, or its text goes back into the field.
      const unsent=lost?.input.kind==='message'?lost.input.text:text;
      if(unsent)write(turns.some(turn=>turn.id===lost?.turnId)||turns.at(-1)?.request===unsent?'':unsent);
      if(open)await assistant.watch(tenant,open.id,options);
    });
  }
  useEffect(()=>{load();return ()=>page.current.abort();},[]);
  /** Something was asked in another window meanwhile. */
  const gap=!running&&turns.some((turn,n)=>n>0&&turn.number>turns[n-1]!.number+1);
  useEffect(()=>{if(gap)load();},[gap]);

  /** While a decision is on its way, no other button of a card can be pressed. */
  async function press(work:()=>Promise<string|undefined>){
    setDeciding(true);setError(null);setSaid(undefined);
    await work().then(setSaid,setError);
    setDeciding(false);changed();
  }
  const decide=(card:AssistantProposal,decision:'approve'|'reject')=>press(async()=>{const decided=await assistant.decide(tenant,card,decision);onDecision(decided);return decided.message;});
  const approveAll=()=>press(async()=>(await assistant.approveAll(tenant,cards,onDecision)).at(-1)?.message);

  return <>
    {turns.map(turn=><article key={turn.id}>
      {turn.request===null?<hr/>:<p dir="auto" style={{whiteSpace:'pre-line'}}>{turn.request}</p>}
      <Reply text={turn.reply}/>
      {turn.activities.map(({id,label,state})=><small key={id}>{label} ({state}) </small>)}
      {turn.problem?<p>{turn.problem.message}</p>:turn.status==='stopped'&&<p>Stopped</p>}
    </article>)}
    {cards.map(card=><ProposalCard key={card.id} card={card} busy={deciding} decide={decision=>decide(card,decision)}
      again={['stale','failed'].includes(card.status)&&card.decidedAt!>(last?.startedAt??'')&&assistant.mayContinue(turns,[card])?()=>ask({kind:'continue'}):undefined}/>)}
    {waiting>0&&<p>Waiting for your decision: {waiting} {assistant.approvable(cards).length>1&&<button disabled={deciding} onClick={approveAll}>Approve all</button>}</p>}
    {said&&<p role="status">{said}</p>}
    {error&&<p role="alert">{error.message}</p>}
    {link==='sending'?<p role="status">Sending …</p>:link==='reconnecting'&&<p role="status">Connecting …</p>}
    {running&&link&&<button disabled={last.stopRequested} onClick={()=>assistant.stop(tenant,last.id).catch(setError)}>{last.stopRequested?'Stopping …':'Stop'}</button>}
    {!link&&lost&&<button onClick={()=>send(lost)}>Send again</button>}
    {!link&&conversationId&&(error||running)&&<button onClick={load}>Load again</button>}
    {assistant.mayContinue(turns,cards)&&<button onClick={()=>ask({kind:'continue'})}>{last!.status==='failed'?'Try again':'Continue'}</button>}
    {full&&<p>This conversation is full. Start a new one to carry on.</p>}
    {!running&&!link&&!full&&<form onSubmit={event=>{event.preventDefault();ask({kind:'message',text});}}>
      <textarea dir="auto" autoFocus={last?.question} value={text} onChange={event=>write(event.target.value)}/><button disabled={!text.trim()}>Send</button>
    </form>}
  </>;
}
const words=(spans:AssistantReplySpan[])=>spans.map(({text,style},n)=>style==='bold'?<strong key={n}>{text}</strong>:style==='code'?<code key={n}>{text}</code>:text);
export const Reply=({text}:{text:string})=><div dir="auto" style={{whiteSpace:'pre-line'}}>{assistantReplyBlocks(text).map((block,n)=>{
  if(block.type!=='list')return block.type==='heading'?<h4 key={n}>{words(block.spans)}</h4>:<p key={n}>{words(block.spans)}</p>;
  const items=block.items.map((spans,m)=><li key={m}>{words(spans)}</li>);
  return block.ordered?<ol key={n} start={block.start}>{items}</ol>:<ul key={n}>{items}</ul>;
})}</div>;
/** Yours. See "A proposal card". */
declare function ProposalCard(props:{card:AssistantProposal;busy:boolean;decide:(decision:'approve'|'reject')=>void;again?:()=>void}):JSX.Element;
```

`onChange` gets the **complete** state every time, first of all the question itself with the ids it has from now on. The client reconnects by itself for as long as it takes, also after a phone has slept, and never asks a question twice. Opening another page of the Portal stops neither an answer nor a question that is still on its way. Aborting the `signal` only ends the listening; without it an old answer would come back into the next conversation.

## The rules that matter

1. **Only the button approves.** Never approve because the owner typed "yes", and never on load, on a timer or by keyboard default.
2. **Show the whole card before Approve is enabled**: every step with every change, all consequences, all warnings, and every single text (`message.messages`, up to 25). Let it scroll, but do not hide a part behind "and 12 more" without a way to open it.
3. **Approve is possible only** when `status` is `waiting` and `waitingFor` is empty. Otherwise show "Decide on #2 first" with a link to that card.
4. **`risk: 'high'` needs a second question** ("Look twice before you approve. Send 3 texts?"). `ASSISTANT_RISK[risk]` has the label and `confirm`. Do not add "cannot be undone": where that is so, the consequences say it.
5. **A decision changes other cards as well.** It unlocks some and takes others back. Replace the card and every card in `others`, and show `message` each time, also after Reject.
6. **"Approve all" is there only** when `approvable(cards)` has more than one. `approveAll` keeps the order, leaves out what needs its own second question and stops at the first card that is not applied. So always say how many cards still wait.
7. **Answers are rendered only through `assistantReplyBlocks`**, never through a Markdown or HTML component. Customers' own words can end up in an answer, and a hidden image would send data out.
8. **Every text gets `white-space: pre-line`**, or emails and answers lose their line breaks. Answers, names and texts of customers also get `dir="auto"`, because some are Arabic or Hebrew.
9. **Never send a question again by yourself.** To go on use `{kind:'continue'}`, only when the owner presses the button, and only when `mayContinue` says so.

## An answer

| Turn | Show |
|---|---|
| `running` | The text so far, the last three `activities` as small lines ("Looking up bookings"), Stop. `stopRequested` comes at once: "Stopping …", button disabled. With `link: 'sending'` or `'reconnecting'` the same and a quiet "Sending …" or "Connecting …". |
| `completed` | The text, and `activities` folded up below it ("4 steps"). With `question: true` put the cursor into the field, because the assistant needs an answer. With a `problem` it was cut short. |
| `stopped`, `failed`, `interrupted` | The text so far, then `problem.message`, or "Stopped" without one |
| `request: null` | It came from Continue. Show a divider instead of a message bubble. |

**What is in sight.** A conversation opens at its newest words with the question field in sight, in the panel and on the full page. While an answer is written the view follows it, but never past the top of a new card, never while the owner has scrolled up, and never back up (`useNewest` in `AssistantDock.tsx`). On the full page the row of views stays on top, and each view begins at its beginning.

**For a screen reader** one polite line says what happens now ("Looking up bookings …") and that the answer is there, with the number of cards that wait. It says nothing about a conversation that was only opened. After a button that is gone the focus stays in the panel, and closing gives it back to the button that opens it. An answer, a question of the assistant or a saved picture only moves it when it is nowhere else: whoever types in a form of the page goes on typing there.

**Continue** is there when `mayContinue(turns,cards)`: after an answer that broke off, where a failed one says "Try again", and once the owner has decided on every card since the last answer. The assistant then goes on with what comes next.

## A proposal card

| Field | On the card |
|---|---|
| `number`, `title` | `#3 Change price of "Deep clean"`. The assistant refers to cards by this number. `turnId` is the answer it belongs to. |
| `steps[]` | One block per step: `target.name`, then `changes` as rows: field, before, after. `before: null` is new, `after: null` is removed. All steps are applied together or not at all. `picture`, if there is one, has the ids of private pictures before and after the change: show them, so that the owner approves what they see. `look`, if there is one, has two designs of the booking forms: draw both, `before: null` is the look of a new business. |
| `message` | From, reply address, and every message: name, address, `detail`, subject, body. Null on an old card with a step `messages.send`: show "The text was erased after 90 days." |
| `consequences`, `warnings`, `risk` | Two lists, where warnings stand out, and `ASSISTANT_RISK[risk].label` while it waits |
| `evidence`, `expiresAt` | Small print: when the business was read, and what the card is based on. When it expires, only if that is close. |

| `status` | Show |
|---|---|
| `waiting` | Approve and Reject, both disabled while a decision is on its way. The outcomes `blocked` and `busy` changed nothing: the card still waits, and `message` says why. |
| `applied` | `receipt.lines` as the result, `receipt.objects` as links with type and name. `receipt.nextSteps` is what only the owner can do now, for example copying new code to their website: show each with a button that opens its screen. |
| `rejected`, `withdrawn`, `expired` | A small, grey card. `problem.message` if there is one. |
| `stale`, `failed` | `problem.message` and a button **Ask the assistant to look again**. It sends `{kind:'continue'}` and is there only while the decision is news to the assistant: `decidedAt` is after the `startedAt` of the last turn, and `mayContinue(turns,[card])`. |

| `type` of an object or a next step | Address in the Portal |
|---|---|
| `booking`, `lead`, `service`, `unit` | `/bookings/<id>`, `/leads/<id>`, `/services/<id>`, `/services/resources/<id>` |
| `booking_form`, `website` | `/booking-journey?service=<id>`, because the id is that of the **service**. The code for the website is there under "Website & installation". |
| `schedule`, `block` | `/settings/availability`. The id is that of a service, a unit, the business or the closure. |
| `category`, `location`, `business`, `automatic_messages` | `/services/categories`, `/settings/locations`, `/settings/business`, `/settings/notifications` |
| `message`, `note` | "Sent messages" and "Notes" on this page. The messages of a card have its id as `proposalId`. |

## Errors (`AssistantError`)

`error.message` is written for the owner. Show it as it is, except after `left`, which means that you have aborted the `signal` yourself.

| Error | Also |
|---|---|
| any with a `question` | It is in the example. `unknown`: nobody knows whether it arrived, so keep it on the screen and offer **Send again** with exactly this `question`, and **Load again** to look. Anything else: it was refused, so take it off the screen and put its text back into the field. |
| `kind: 'session'` | The Portal shows the sign-in instead of this page (the samples have none). The example keeps what was typed in `sessionStorage`, so that it is in the field again afterwards. |
| `reason: 'LIMIT_REACHED'`, `'DISABLED'`, `'NOT_CONNECTED'` | Load the overview and show its `notice`. |
| everything else | **Load again**: the conversation, the settings or the note |

## The screen "Operator AI" (`/operator`), control by control

| On the screen | Where it comes from |
|---|---|
| Status pill, notice | `overview.status`, `overview.notice`. Anything but `ready` only stops new questions. Reading, deciding, notes and settings keep working. |
| Mode: explain or act | Next to the text field, with the words of `ASSISTANT_CONTROLS`, because the assistant tells owners to choose "Only explain" or "Prepare changes". Sent as `mode` with every question. |
| Conversation list | `conversations(tenant)`, last used first. Rename and delete are there. Deleting also takes back its cards that still wait, so say that and ask first. `proposals(tenant,{waiting:true})` has the `conversationId` of each. |
| Conversation | `conversation(tenant,id)`: 20 turns with their cards. While `hasEarlier`, a button loads those `before` the first turn number. Put them in front, and sort the cards by number. When `conversation.state` is `full`, offer a new conversation instead of the text field. |
| Business, role, time | `overview.business`, `overview.role`, `overview.now`. Show every time in `overview.business.timezone`, and compare it with `overview.now`, not with the clock of the browser: the samples begin on the day of their recording. "Resource" of the demo page has no counterpart, so leave it out. |
| Authority, allowlist, risk policy | `overview.capabilities`: per area whether it can look things up and propose changes. `ASSISTANT_RISK` |
| Provider connections | `overview.connections`: AI, email, texts. `simulated` means that nothing real happens. Say so. |
| Usage | `overview.usage`: `used` of `limit` as a percentage, and when it starts again (`resetsAt`). The unit means nothing to an owner. |
| All open cards | `proposals(tenant,{waiting:true})`, and without the filter the history. The number for a badge: `overview.waitingProposals`. `conversationId: null` means that the conversation was deleted. Every conversation begins with #1, so show its title as well, from the list of conversations. |
| Setup checklist | `setup(tenant)`. `attention`: it was done and does not work any more. `unavailable`: the owner cannot do anything about it now. |
| Notes | `notes`, `saveNote`, `deleteNote`: what the business has asked its assistant to remember. A new note gets its `id` (`crypto.randomUUID()`) and `revision: 0` when its form opens. Then after `unknown` exactly this can be saved again and is not stored twice. After `STALE` load the notes again. |
| Settings | `saveSettings`: on or off, name, tone, standing wishes, and `ASSISTANT_CONTROLS.shareContactDetails` |
| Sent messages | `outboundMessages`. `queued` can last for hours, because a message above the daily limit waits for a free place. Until then `cancelMessage` works. `sent` means that the provider accepted it, not that somebody read it. Show `problem.message`; after `TOO_LONG` the owner has to shorten the words in `/settings/notifications`. Mark what is `automatic`. `body: null`: its text was erased, too. |

**Pages.** Conversations, cards and sent messages come 30 at a time (10 in the samples). While `nextCursor` is not null, show "More" and pass it as `cursor`.

**Limits.** An owner has 90 requests and 12 questions a minute, which is plenty for a screen that does not poll. Three answers of one business can be written at the same time, the next question is refused with `BUSINESS_BUSY`. Load the overview and the list of conversations when the page opens, after every answer and decision, and when an answer is left, but only once after "Approve all". Load the checklist, notes and sent messages when their part is opened, and an open checklist again after an applied card. `ASSISTANT_LIMITS` from `@lumin/contracts` has the most characters for every field. Say at the field when a text is too long, because the error leaves open what is wrong.

## Before you call it finished

Look at every sample on a phone and on a desktop screen: `createAssistantFixture('set-up')`. A second argument makes something go wrong on top: `{fault:'connection-lost'}`, `question-lost`, `checkout-running` (an approval has to wait), `offline`, `signed-out`, `forbidden`, `off` and every `reason` of an error. `pace` is the time between two words in milliseconds; use 0 in tests.

| Sample | What it shows | What has to be right |
|---|---|---|
| `new-business` | Nothing yet, an open checklist | The first question prepares the whole setup. Press "New conversation" in the middle of it, and the list shows the one that goes on. |
| `set-up` | Six cards that depend on each other | Approve cannot be pressed twice, and on #2 not before #1 is decided. Approve #1, and #2 is unlocked. Reject #1, and #2, #3, #5 and #6 are taken back, while #4 stays. "Approve all" sets up everything, also after #1. Then there is Continue. |
| `conversation` | Two conversations, notes, an answer that ends with a question | The cursor is in the field. The next answer brings three cards. |
| the same with `question-lost` | A question that does not get through | It is on the screen at once, and Send again asks it only once. After Stop, Load again takes it away and puts its text back into the field. With `TOO_FAST` that happens by itself. |
| `writing` | The page opens while an answer is being written | It goes on growing, also after a reload. "New conversation" in the middle of it stays empty. Signing out shows nothing of it to the next person. |
| `decided`, `outdated` | Every way a card can end, and one that turns out to be outdated when it is approved | #7 has two next steps, each with its own button. The links open the right pages. "Look again" goes away after the next answer and stays away. What was typed before pressing it is still in the field. |
| `many-texts` | One card with 25 texts and high risk | All 25 texts are there with their line breaks. Approve asks a second time, "Approve all" is not there, and afterwards the texts are in the list of sent messages. |
| `cancellation`, `problems` | A cancellation with its email, and answers that were stopped, cut short, declined, too busy and interrupted | Try again and Continue are there only for the last answer. |
| `strange-text` | HTML, links, a very long word and other scripts | The first answer shows `<img …>`, `<script>` and `![picture](…)` letter by letter. **A picture, a link or an alert means that the screen is not safe.** Nothing is wider than the screen. |
| `history` | What collects over time: a message in every status, a failed card, setup steps that need attention, a test connection | "More" in every list, and earlier turns |
| `full`, `limit-reached`, `switched-off`, `not-connected` | No new question is possible | `full` offers a new conversation. In the others the waiting card can still be decided. `switched-off` can be switched on in its settings. |
