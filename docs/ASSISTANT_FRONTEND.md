# Connecting a front end to the assistant

Every business account has one assistant. The backend is finished: it holds the conversation, looks things up, prepares changes as **proposals**, carries out what the owner approves and sends messages. The front end shows what the backend sends and passes on four things: a question, Stop, Approve and Reject.

Do not build any of this in the front end: prompts, model calls, retries of a question, merging of events, rules about what may be approved, or texts for cards. If a rule seems to be missing, it belongs in the backend.

## What to build in the Portal

The backend, the client and the sample data are there. What is missing is the screen. This text can be given to Cursor as it is:

> Read `docs/ASSISTANT_FRONTEND.md` completely and follow its rules. Build the connected assistant screen of the Portal.
>
> 1. Add `apps/portal/src/connected/ConnectedAssistant.tsx`, with small components next to it, on top of `client.assistant` of the runtime client. Look at `ConnectedAnalytics.tsx` for how a connected page gets `client` and `tenantId` and drops everything when the owner or the business changes. The look comes from the demo page `apps/portal/src/pages/platform/Operator.tsx`.
> 2. Give `PortalRoutes` a slot `operator`, the way `analytics` works: `<Route path="operator" element={operator ?? page(…)} />`. Fill it in `ConnectedPortal.tsx`, and show the menu entry "Operator AI" in the connected Portal (`Layout.tsx`, today `demo: true`).
> 3. If `client.assistant.overview` fails with `kind: 'off'`, this deployment has no assistant. Then keep the page as it is today and leave out the menu entry.
> 4. Build and test every state with `createAssistantFixture` first, all scenarios and all faults, on a phone and on a desktop. Then try it against `npm run assistant:demo`.
> 5. Do not change anything in `apps/api`, `packages/assistant`, `packages/contracts` or `packages/runtime-client`. If something is missing there, write down what and why instead of working around it.
> 6. Work through the list at the end of the guide before you call it finished.

## Three ways to run it

| | What you need | What you see |
|---|---|---|
| **Sample data** | Nothing. `createAssistantFixture('set-up')` is the real client, played from a recording. | Every state of the screen, also the rare ones. Use it for components and visual tests. |
| **Demo server** | `npm run assistant:demo`, no database and no keys | The real engine, tools, cards and approvals on fourteen made-up businesses in memory: every kind of business, once in business and once just signed up. It answers a list of questions by a script, and everything with an AI key. |
| **Staging** | A signed-in owner and an API with `BOOKING_LUMIN_ASSISTANT=1` | The real thing |

All three speak the same contract, `packages/contracts/src/assistant.ts`, through the same client, `packages/runtime-client/src/assistant.ts`. In the Portal it is already there as `client.assistant` of `createRuntimeClient`.

```ts
// Demo server. http://localhost:8787 lists the businesses and what you can ask. Front ends on the usual local ports are
// allowed; set ASSISTANT_DEMO_ORIGIN for another address.
import {createAssistantClient} from '@lumin/runtime-client';
const assistant=createAssistantClient('http://localhost:8787',fetch,()=>({token:'booking-lumin-demo',generation:0}),()=>{});
const tenant='d0000000-0000-4000-8000-000000000011'; // Sunny Side Cleaning

// Sample data, only in tests and previews.
import {createAssistantFixture,FIXTURE_TENANT} from '@lumin/runtime-client/src/assistant-fixture';
const sample=createAssistantFixture('conversation');
```

| Scenario | What it shows |
|---|---|
| `new-business` | Nothing yet, an open checklist. The first question prepares the whole setup. |
| `set-up` | Six cards that depend on each other (`waitingFor`), and Continue once they are approved |
| `conversation` | Two conversations, notes, an answer that ends with a question, and three new cards after the next message |
| `writing` | The page opens while an answer is being written |
| `decided` | Every way a card can end: applied with a receipt and a next step, rejected, replaced, outdated, expired |
| `outdated` | A card that turns out to be outdated when it is approved |
| `many-texts` | One card with 25 texts and high risk |
| `cancellation` | A cancellation and its email on one card |
| `problems` | Answers that were stopped, cut short, declined, too busy and interrupted |
| `strange-text` | HTML, links, a very long word and other scripts in names and answers |
| `full` | A conversation that cannot go on |
| `limit-reached`, `switched-off`, `not-connected` | No new questions, but cards can still be decided |

A second argument makes something go wrong on top: `createAssistantFixture('conversation',{fault:'connection-lost'})`. Faults are every `reason` in the table of errors below, `connection-lost`, `checkout-running` (an approval has to wait), `offline`, `signed-out`, `forbidden` and `off`. `pace` is the time between two words in milliseconds; use 0 in tests.

## The smallest screen that works

```tsx
function Chat({assistant,tenant}:{assistant:AssistantClient;tenant:string}){
  const [live,setLive]=useState<LiveTurn|null>(null),[error,setError]=useState<AssistantError|null>(null);
  const conversationId=useRef<string>();
  async function ask(input:AssistantTurnInput){
    setError(null);
    try{
      const {conversation}=await assistant.send(tenant,{mode:'act',input,conversationId:conversationId.current},{onChange:setLive});
      conversationId.current=conversation.id;
    }catch(problem){setError(problem as AssistantError);}
  }
  return <>
    {live&&<Answer turn={live.turn} link={live.link}/>}
    {live?.proposals.map(proposal=><ProposalCard key={proposal.id} proposal={proposal}
      decide={decision=>assistant.decide(tenant,proposal,decision)}/>)}
    {live?.turn.status==='running'
      ?<button onClick={()=>assistant.stop(tenant,live.turn.id)} disabled={live.turn.stopRequested}>Stop</button>
      :<Composer onSend={text=>ask({kind:'message',text})}/>}
    {error&&<Problem error={error}/>}
  </>;
}
```

`send` resolves when the answer is finished. `onChange` gets the **complete** state every time, so there is nothing to merge. The client reconnects by itself and never asks a question twice.

## The rules that matter

1. **Only the button approves.** Never approve because the owner typed "yes", and never approve on load, on a timer or by keyboard default.
2. **Show the whole card before Approve is enabled**: every step with every change, all consequences, all warnings, and for messages every single text (`message.messages`, up to 25). If it is long, let it scroll, but do not hide a part behind "and 12 more" without a way to open it.
3. **Approve is possible only** when `status` is `waiting` and `waitingFor` is empty. Otherwise show "Decide on #2 first" with a link to that card.
4. **`risk: 'high'` needs a second question** ("This cannot be undone. Send 3 texts?"). `ASSISTANT_RISK[risk]` has the label and `confirm`.
5. **One button for all.** When more than one card waits, show "Approve all" above them and call `assistant.approveAll(tenant,proposals,onDecision)`. It keeps the order, leaves out what needs its own second question, and stops at the first card that is not applied. The assistant tells owners about this button and never explains an order.
6. **Answers are rendered only through `assistantReplyBlocks(turn.reply)`**, never through a Markdown or HTML component. Customers' own words can end up in an answer, and a hidden image would send data out.
7. **Never send a question again.** To go on after a problem use `{kind:'continue'}`, and only when the owner presses the button.
8. Leaving the page does not stop an answer. When a conversation is opened and its last turn is `running`, call `assistant.watch(tenant,turn.id,{onChange})`.

## Every state of an answer (`turn.status`)

| Status | Show |
|---|---|
| `running` | The text so far, `activities` as small lines ("Looking up bookings"), Stop. With `stopRequested`: "Stopping …", button disabled. With `link:'reconnecting'`: a quiet "Connecting again …", nothing else changes. |
| `completed` | The text. With `question:true` put the cursor into the input, because the assistant needs an answer. With `problem` (`CUT_SHORT`, `TIME_LIMIT`) also its `message` and **Continue**. |
| `stopped` | The text so far, "Stopped", **Continue**. |
| `failed` | `problem.message`. **Try again** only if `problem.retryable`. |
| `interrupted` | `problem.message` and **Continue**. |

Continue and Try again both send `{kind:'continue'}`. Also offer Continue once the owner has decided on the last open proposal of a finished answer: the assistant then goes on with what comes next. A turn with `request: null` came from this button. Show a divider instead of a message bubble.

## A proposal card

| Field | On the card |
|---|---|
| `number`, `title` | `#3 Change price of "Deep clean"`. The assistant refers to proposals by this number. |
| `steps[]` | One block per step: `target.name`, then `changes` as rows: field, before, after. `before: null` is new, `after: null` is removed. All steps are applied together or not at all. |
| `message` | From, reply address, and every message: name, address, `detail`, subject, body |
| `consequences`, `warnings` | Two lists. Warnings stand out. |
| `risk` | `ASSISTANT_RISK[risk].label` |
| `evidence` | Small print: when the business was read, and what the proposal is based on |
| `waitingFor` | "Decide on #2 first" |
| `expiresAt` | Only when it is close |

| `status` | Show |
|---|---|
| `waiting` | Approve and Reject |
| `applied` | `receipt.lines` as the result. `receipt.objects` can link to the screens. `receipt.nextStep` is something only the owner can do now, for example copying new code to their website: show it with a button that opens that screen. |
| `rejected`, `withdrawn`, `expired` | A small, grey card. `problem.message` if there is one. |
| `stale`, `failed` | `problem.message` and a button **Ask the assistant to look again**, which sends `{kind:'continue'}` |

`decide` always returns the current proposal together with an `outcome`. Replace the card with it. `blocked` and `busy` changed nothing, so the card still waits: show `message` next to the buttons. While a decision is on its way, disable both buttons of that card.

## Errors (`AssistantError`)

| `kind` | `reason` | What to say or do |
|---|---|---|
| `refused` | `CONVERSATION_BUSY` | An answer is being written in another tab. Load the conversation and watch it. |
| | `CONVERSATION_FULL` | "This conversation is full." Offer a new one. |
| | `BUSINESS_BUSY`, `TOO_FAST` | "One moment, please." Keep the text in the input. |
| | `LIMIT_REACHED`, `DISABLED`, `NOT_CONNECTED` | Load the overview and show its `notice`. |
| | `NOTHING_TO_CONTINUE` | Hide Continue. |
| | `STALE` | Load the settings, note or proposal again. |
| | `NOT_FOUND` | It was deleted, or belongs to another owner. |
| | `NOTES_FULL` | Delete a note first. |
| `session` | | Sign in again. The answer goes on and is there afterwards. |
| `forbidden` | | Only the owner of the business can use the assistant. |
| `off` | | Hide the assistant. This deployment has none. |
| `invalid` | | The text is empty or longer than `ASSISTANT_LIMITS.message`. |
| `dependency`, `unknown` | | "Could not be loaded" with a button to load again. |

## The screen "Operator AI" (`/operator`), control by control

| On the screen | Where it comes from |
|---|---|
| Status pill, notice | `overview.status`, `overview.notice`. Anything but `ready` only stops new questions. Reading, deciding, notes and settings keep working. |
| Mode: explain or act | A switch next to the text field, sent as `mode` with every question. The assistant tells owners that it is there. |
| New conversation | Forget the `conversationId`. The next `send` starts one. |
| Conversation list | `conversations(tenant)`, newest first. Rename and delete are there. |
| Conversation | `conversation(tenant,id)`: 20 turns with their proposals. Older ones with `before` = first turn number. |
| Send, Stop | `send`, `stop` |
| Business, role, time | `overview.business`, `overview.role`, `overview.now` |
| Authority, action allowlist | `overview.capabilities`: per area whether it can look things up and propose changes |
| Provider connections | `overview.connections`: AI, email, texts. `simulated` means that nothing real happens. Say so. |
| Usage | `overview.usage`: `used` of `limit`, starts again at `resetsAt` |
| Risk policy | `ASSISTANT_RISK` |
| Proposed action, Approve, Reject, receipt | The proposal card above. All open ones: `proposals(tenant,{waiting:true})`. The number for a badge: `overview.waitingProposals`. |
| Setup checklist | `setup(tenant)`. Load it after the chat is usable, and again after an applied proposal. |
| Notes | `notes`, `saveNote`, `deleteNote`: what the business has asked its assistant to remember |
| Settings | `saveSettings`: on or off, name, tone, standing wishes, whether the assistant may see customers' contact details |
| Sent messages | `outboundMessages`, and `cancelMessage` while a message is still `queued`. `sent` means that the provider accepted it, not that somebody read it. |

Load the overview when the screen opens, after every finished answer and after every decision.

## Before you call it finished

- [ ] Every scenario of the sample data looks right on a phone and on a desktop screen, and every fault as well.
- [ ] Approve cannot be pressed twice, cannot be pressed while something else has to be decided first, and asks again at high risk.
- [ ] "Approve all" sets up the business in `set-up` completely, and leaves the card in `many-texts` alone.
- [ ] A message to 25 people shows all 25 texts.
- [ ] Reloading the page in the middle of an answer shows it growing again.
- [ ] Signing out in the middle of an answer shows nothing of it to the next person.
- [ ] With `overview.status` other than `ready`, waiting proposals can still be decided.
- [ ] An answer that contains `<img src=x>` or a link shows it as plain text.
