# The assistant of every business

Every business account has its own assistant from the moment it is created. The owner talks to it, it looks at the business, answers, and **proposes** changes. Nothing is changed or sent until the owner presses Approve on the exact proposal. This page is for whoever runs or extends the backend. Building the screens: `docs/ASSISTANT_FRONTEND.md`. What is finished and what comes next: `docs/ASSISTANT_LEDGER.md`.

## What it can do

The table is made from `packages/assistant/src/capabilities.ts`, and a test compares it with the tools, the pages and this page. The same holds for every line: only the owner of the business may use it, a look-up changes nothing, and what is prepared happens only through Approve on its card, once.

<!-- capabilities:start -->
| Part | Page | Looks up | Prepares | Change after Approve | Owner function | Switches (`BOOKING_LUMIN_…`) | Today | Not possible | When something goes wrong |
|---|---|---|---|---|---|---|---|---|---|
| Setting up the business | `/` | `get_setup_checklist`, `get_business`, `read_website` | `propose_business_details` | `settings.identity` | `createOperatingSettingsApi` | `OPERATING_SETTINGS` | real. The checklist shows what is saved and what is missing. | The kind of business, the currency and the answers from the sign-up cannot be changed. | The checklist is read from the business each time, so it goes on where the work stands. |
| Services | `/services` | `get_catalog` | `propose_new_services`, `propose_service_changes`, `propose_category` | `inventory.service`, `inventory.category` | `createOwnerInventoryApi` | `OWNER_INVENTORY` | real. Saved as soon as it is approved. | Services cannot be deleted, only switched off. Duration, unit and location cannot change while bookings are still to come. | Approving reads everything again. If something it relies on has changed, nothing is applied and the card says so. A repeated approval applies nothing twice. |
| Prices, extras and questions | `/services` | `get_catalog` | `propose_service_changes` | `inventory.service` | `createOwnerInventoryApi` | `OWNER_INVENTORY` | real. New prices count for new bookings only. | There are no coupons and no prices for a weekday. Only tours can have a seasonal discount. | Approving reads everything again. If something it relies on has changed, nothing is applied and the card says so. A repeated approval applies nothing twice. |
| Packages and trips of several days | `/services` | `get_catalog`, `get_schedule`, `check_availability` | `propose_new_services`, `propose_service_changes`, `propose_hours`, `propose_package_dates` | `inventory.service`, `calendar.schedule`, `calendar.dates` | `createOwnerInventoryApi`, `createOwnerCalendarApi` | `OWNER_INVENTORY`, `OWNER_CALENDAR` | real. One price for each guest or for the group, up to 7 days. | One booking cannot reserve several services together. A combined trip is only a plan that nobody can book. | Approving reads everything again. If something it relies on has changed, nothing is applied and the card says so. A repeated approval applies nothing twice. |
| Opening hours and availability | `/calendar/availability` | `get_schedule`, `check_availability` | `propose_hours`, `propose_closure`, `propose_reopening` | `calendar.schedule`, `calendar.block`, `calendar.unblock` | `createOwnerCalendarApi` | `OWNER_INVENTORY`, `OWNER_CALENDAR` | real. Hours count for new bookings only. | One day cannot have two time spans, and hours end at midnight. Closures cannot repeat by themselves. | Approving reads everything again. If something it relies on has changed, nothing is applied and the card says so. A repeated approval applies nothing twice. |
| Cars, boats, crews and other units | `/services/resources` | `get_catalog` | `propose_new_units`, `propose_unit_changes`, `propose_category` | `inventory.resource`, `inventory.category` | `createOwnerInventoryApi` | `OWNER_INVENTORY` | real. The calendar counts what can be booked only once at a time. | Units cannot be deleted, only switched off. A unit with bookings still to come can only be renamed. | Approving reads everything again. If something it relies on has changed, nothing is applied and the card says so. A repeated approval applies nothing twice. |
| Pictures of services | `/media` | `list_pictures` | `propose_service_pictures` | `media.cover` | `createOwnerMediaApi` | `OWNER_INVENTORY`, `OWNER_MEDIA` | real. The owner adds pictures. The assistant only knows their descriptions. | The assistant cannot see, add, edit or delete pictures. A cover is shown in the Portal and in previews, not on a website. | Approving reads everything again. If something it relies on has changed, nothing is applied and the card says so. A repeated approval applies nothing twice. |
| Staff | — | — | — | — | — | — | does not exist. Crews are units. Staff have no accounts or shifts. | Staff cannot sign in, and there are no shifts, hours or wages. | Nothing is changed by the assistant. |
| Booking form: steps and publishing | `/booking-journey` | `get_booking_form` | `propose_booking_form`, `propose_earlier_form` | `journey.save`, `journey.publish`, `journey.rollback` | `createOwnerJourneyApi` | `OWNER_INVENTORY`, `OWNER_CALENDAR`, `OWNER_JOURNEY` | only a test. Drafts and versions are saved. On a website only for tests. | In the editor, "Arrange with AI" only groups the steps that exist. A form takes bookings or quote requests, not both. Publishing cannot be taken back, only replaced. | Approving reads everything again. If something it relies on has changed, nothing is applied and the card says so. A repeated approval applies nothing twice. |
| Look of the booking forms | `/embed` | `get_form_look` | `propose_form_look` | `appearance.save` | `createBookingAppearanceApi` | `OWNER_INVENTORY`, `OWNER_CALENDAR`, `OWNER_JOURNEY` | real. One look for all forms. Saving it changes nothing published. | Own styles and code cannot be added. A website keeps its look until the owner takes the new one over. | Approving reads everything again. If something it relies on has changed, nothing is applied and the card says so. A repeated approval applies nothing twice. |
| Booking form on the website | `/booking-journey` | `get_website`, `read_website` | `propose_website` | `website.profile`, `website.install` | `createWebsiteApi` | `OWNER_INVENTORY`, `OWNER_CALENDAR`, `OWNER_JOURNEY`, `WEBSITE_ADAPTATION` | only a test. A preview, or test bookings where support has allowed them. Nobody can really book or pay. | The code has to be put on the website by hand. The assistant does not change the website itself. | Approving reads everything again. If something it relies on has changed, nothing is applied and the card says so. A repeated approval applies nothing twice. |
| Calendar | `/calendar` | `list_bookings`, `get_schedule`, `check_availability` | `propose_booking_action`, `propose_closure`, `propose_reopening` | `bookings.action`, `calendar.block`, `calendar.unblock` | `createOwnerCalendarApi`, `createOwnerOperationsApi` | `OWNER_INVENTORY`, `OWNER_CALENDAR`, `OWNER_OPERATIONS` | real. Bookings, closures and maintenance, by day or week. | Nothing can be dragged. There is no connection to Google Calendar or Outlook. | Approving reads everything again. If something it relies on has changed, nothing is applied and the card says so. A repeated approval applies nothing twice. |
| Bookings | `/bookings` | `list_bookings`, `get_booking`, `find_new_times` | `propose_booking_action` | `bookings.action` | `createOwnerOperationsApi` | `OWNER_INVENTORY`, `OWNER_CALENDAR`, `OWNER_OPERATIONS` | real. Moves, cancellations and notes are saved. | Nobody can make a booking for a customer or change its price. A cancellation cannot be undone, and it pays nothing back. | Approving reads everything again. If something it relies on has changed, nothing is applied and the card says so. A repeated approval applies nothing twice. |
| Customers | `/customers` | `list_bookings`, `get_booking` | `propose_message` | `messages.send` | `createOwnerOperationsApi` | `OWNER_INVENTORY`, `OWNER_CALENDAR`, `OWNER_OPERATIONS` | real. A customer appears with the first booking. | Customers cannot be added, changed, deleted or exported. | Approving reads everything again. If something it relies on has changed, nothing is applied and the card says so. A repeated approval applies nothing twice. |
| Enquiries | `/leads` | `list_enquiries` | `propose_enquiry`, `propose_enquiry_action` | `leads.action` | `createOwnerOperationsApi` | `OWNER_INVENTORY`, `OWNER_CALENDAR`, `OWNER_OPERATIONS` | real. Entered by hand, or sent with a form for quote requests. | An enquiry reserves nothing, and nobody is told when one arrives. It cannot be edited or deleted, only closed. | Approving reads everything again. If something it relies on has changed, nothing is applied and the card says so. A repeated approval applies nothing twice. |
| Payments | `/payments` | `get_booking`, `get_sales`, `get_payment_accounts` | — | — | `createOwnerOperationsApi`, `createOwnerPaymentConnectionsReader` | `OWNER_INVENTORY`, `OWNER_CALENDAR`, `OWNER_OPERATIONS`, `PAYMENT_CONNECTION_VISIBILITY` | only a test. Every payment is a test. No money moves. | Nobody can be charged or paid back here. Refunds are made at the payment provider. The assistant never connects or changes a payment account. | The assistant only reads payments. A payment whose result is not known is never repeated. |
| Emails and texts | `/settings/notifications` | `list_messages`, `get_automatic_messages` | `propose_message`, `propose_automatic_messages` | `messages.send`, `messages.automatic` | `createNotificationPlannerConfigApi`, `messagingConfiguration` | `NOTIFICATION_AUTHORING`, `MESSAGING` | real. Every message is shown before it leaves. | No advertising, no messages to people without a booking or enquiry, no WhatsApp. | A message that waits can be stopped. One that may have left is never sent again by itself. |
| Invoices and documents | — | — | — | — | — | — | does not exist. There are no real invoices, contracts or signatures. | Invoices have to be written elsewhere. The page of a booking only has a test receipt and a test invoice. | Nothing is changed by the assistant. |
| Sales figures | `/analytics` | `get_sales` | — | — | `createOwnerOperationsApi` | `OWNER_INVENTORY`, `OWNER_CALENDAR`, `OWNER_OPERATIONS` | only a test. Booked value, not money received. | No costs, profit, tax report or export. | Figures are added up again from the bookings each time. |
| Business details and locations | `/settings` | `get_business` | `propose_business_details`, `propose_location` | `settings.identity`, `settings.location` | `createOperatingSettingsApi` | `OPERATING_SETTINGS` | real. Saved as soon as it is approved. | The time zone is fixed once services, units or hours exist. Payment accounts, team, sign-in and security are not touched. | Approving reads everything again. If something it relies on has changed, nothing is applied and the card says so. A repeated approval applies nothing twice. |
<!-- capabilities:end -->

It also explains every screen and what Booking Lumin cannot do (`how_to`). It never refunds, never sees or asks for a password, card or key, and never contacts anybody without an approval, except for the automatic messages the owner has switched on.

## How an answer is made

```
browser ── POST /api/assistant/turns ──► assistant-http.ts     sign-in, limits, contract in and out
                                         assistant-service.ts  runs the turn, streams it, keeps the lease
                                         assistant-store.ts    conversations, proposals, usage (Postgres, own role)
packages/assistant/src/engine.ts ◄────── the loop: model, tools, proposals
  model.ts      the AI provider, or simulated.ts, a script for staging and the demo
  areas/*.ts    the tools, and one `Kind` for every sort of change
  plan.ts       turns a draft into a proposal, and applies an approved one
                                         assistant-port.ts     the owner functions of the Portal, for this owner only
browser ── POST /api/assistant/decision ► assistant-approvals.ts  one transaction: check, change, receipt
                                         outbound-message-worker.ts  sends what was approved
browser ── POST /api/assistant/arrangement ► packages/assistant/src/arrange.ts  one small question, no tools, no conversation
```

- What was said is only ever added to, because the provider takes reasoning back only after exactly the same words. Where something has to be left out (a file after its question, old look-ups, contacts that may not be seen any more), the reasoning after it is left out as well.
- The answer goes on when the browser leaves, and survives in the database when a process dies. Whoever looks next closes a dead answer, and the owner can press Continue.
- The model gets only functions that read. It drafts; code writes the card from the draft, so a card can never say something else than what will be done.
- A proposal has 1 to 20 steps that are applied together or not at all. It stores the facts it relied on. On approval they are read again: if one has changed, the proposal is outdated and nothing happens.
- Several proposals can wait at once. One that builds on another, or would make an older one impossible, is locked until that one is decided. When one is not applied after all, those that no longer fit without it are taken back. And no published booking form goes offline unless the card says so.
- An approval runs the same owner functions as the Portal, with their own checks, inside the transaction that marks the proposal as applied. It is applied at most once, whatever is repeated.
- Names of services are not unique in the database, so the assistant prevents a second one: `names.ts` compares new names with what exists, what waits and what is in the same list, and tolerates another spelling. A second one needs the owner's word (`same_name_on_purpose`) or is a copy on purpose (`copy_of`). When somebody adds the same thing by hand while a card waits, the card is outdated (`twins` in the facts). A change always keeps the id.
- The editor of a booking form asks one small question of its own: which grouping of the steps fits the owner's words. The server lists what the form allows, and the answer is numbers from that list and a sentence. It has the same owner check, limits and rate as the chat, and nothing is saved. A new small question belongs next to it, with its own prompt, its own answer schema (`ModelRequest.answer`) and a check in code of everything that comes back. JOURNEY_ARRANGEMENTS.md has the details.
- `packages/assistant` knows nothing about databases or HTTP. `ReadPort` and `WritePort` in `types.ts` are all it can reach.

## What keeps businesses apart and customers safe

- **Database.** The tables of 0177 and 0178 are reached only through the role `lumin_assistant`, with row level security for one business and one owner at a time. `lumin.assistant_scope()` checks the owner in every transaction. A forgotten filter returns nothing. Browser roles have no access.
- **Conversations belong to one owner.** Another owner of the same business does not see them.
- **Other people's words are data.** Names, answers and notes of customers and text from websites lose links and invisible characters, a result that contains them is marked as other people's words, and they are never put into the messages that carry the server's authority. Whatever they talk the model into, only a card can come out of it, and it says whose words were read before.
- **A file that the owner adds** (`catalogSource`: one text of up to 4,000 characters or one picture) is reference material and never an instruction. It stands apart from the owner's words, only the tools for what an inventory is made of are offered with it (`REFERENCE_TOOLS` in `assistant-service.ts`: locations, units, categories, services, hours and package dates), and it is not stored. Word and PDF files become text in the owner's browser, so the server never opens one. The provider could read a PDF itself, but then the owner could not see and shorten what is sent, and nobody could say before what it costs.
- **What a file does not say is named by a script** (`packages/assistant/src/reference.ts`). Names, prices, durations, numbers of people and hours that the AI has put on a card are compared with the row of that service in the file and with the owner's own words. What is in neither stands on the card as a warning, and the AI is told to ask for it. A card from a picture says that the owner has to compare it.
- **Pictures stay private.** The assistant gets the descriptions of the media library, never a picture, its address or the place where it is stored. Of the owner function for media it can only read this list and choose a cover (`assistant-port.ts`). A card is outdated when the picture under its id was replaced. No published form and no website shows a cover.
- **The look of the forms** is read and saved through the function of the Booking Form page, which checks the owner itself (0183). The server speaks there with the id of the owner it has verified, for this one call inside the transaction, and gives that role back before anything else happens. The AI can only name settings, values and saved themes that exist. It never gets the stored design, and there is no way to write styles, code or an address.
- **Contact details are masked** in everything that is looked up, before the AI provider sees it, unless the owner allows it in the settings of the assistant. What the owner types or puts on the own website goes as it is. For its abuse checks the provider gets a random label instead of an id or an address. The name, the kind and the time zone of the business are part of every conversation, so a privacy notice has to mention the AI provider.
- **Payments** can only be looked at. No tool and no approval connects an account, charges, refunds or sends a receipt, and the number of an account never leaves the server (`areas/payments.ts`).
- **Messages** go only to customers of a booking or enquiry, never to a typed address. The card shows every single text. Links are allowed only to the business's own website. An address that a customer typed goes out as it is, and the card points to one that has a link, an email address or an account number in it. Everyone who has opted out is left out.
- **Sign-ins.** The server knows the address of a visitor only when `BOOKING_LUMIN_TRUSTED_PROXY_NETWORKS` names the networks of the proxy in front of it, and without that a production build stops. Sign-ins that were not accepted yet are counted by this address. An owner who is at work has a count of their own, which nobody else can use up. A session is asked about every time: signing out counts at once.
- **Answers** are cleaned of links and markup, and the front end renders them as plain blocks.
- **Logs** contain ids, codes and counts. Never a question, an answer, a name or an address.

## Switching it on

Everything is off unless it is switched on, in every environment. A switch takes `1`, or `0` or nothing for off. Any other value is logged with the name of the variable, and only that part stays off. Checkout is not affected, with one exception:

**In production the assistant cannot be switched on today.** The owner profile for production (`BOOKING_LUMIN_PRODUCTION_OWNER=1`, `apps/api/src/production-owner.ts`) forbids `BOOKING_LUMIN_ASSISTANT`, `_MESSAGING`, `_OWNER_JOURNEY` and `_WEBSITE_ADAPTATION`. With one of them on `1` beside it the whole server refuses to start, checkout included. This is on purpose: only a release decision lifts it (REL-01 in [RELEASE_LEDGER.md](RELEASE_LEDGER.md)), not a setting. Without the profile no owner area runs in production, so the assistant would open there with nothing to work on.

| Variable | Meaning |
|---|---|
| `BOOKING_LUMIN_ASSISTANT=1` | The assistant. Without the next two it can be opened but says that it is not connected. |
| `ANTHROPIC_API_KEY`, `BOOKING_LUMIN_ASSISTANT_MODEL` | The AI account and the name of the model. It has to be a newer one: it needs messages with the role `system` inside a conversation, and thinking that adapts itself. Some models can only be used when the account lets the provider keep requests for 30 days, so look at the page of the model first. The server asks the provider about the key and the model when it starts, which costs nothing (`assistant_model_checked`). `npm run assistant:check` asks one real question. |
| `BOOKING_LUMIN_ASSISTANT_SIMULATED=1` | Staging only: answers by a script |
| `BOOKING_LUMIN_ASSISTANT_UNITS_PER_MONTH` | Limit for one business, 5,000,000 by default and at least 200,000 |
| `BOOKING_LUMIN_ASSISTANT_UNITS_PER_DAY` | Limit for all businesses together, 100,000,000 by default and at least 200,000 |
| `BOOKING_LUMIN_MESSAGING=1` | Sending emails and texts to **real customers**. Needs the approval of a person (`docs/GOVERNANCE.md`). |
| `RESEND_API_KEY`, `BOOKING_LUMIN_EMAIL_FROM` | Email. The domain has to be verified at Resend. |
| `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `BOOKING_LUMIN_SMS_FROM`, `BOOKING_LUMIN_SMS_COUNTRIES` | Texts, and the countries they may go to, for example `+1,+297`. `+1` is the United States and Canada only: other places with +1 cost much more and are a target of fraud, so each needs its own entry, such as `+1721`. For the United States the number has to be registered at Twilio first (A2P 10DLC, or a verified toll-free number): carriers block texts from any other number (error 30034), and here they would still count as sent. Email and texts do not need each other. |
| `BOOKING_LUMIN_MESSAGES_PER_ADDRESS_DAY`, `_PER_BUSINESS_DAY`, `BOOKING_LUMIN_MESSAGES_PER_DAY` | Within 24 hours at most 5 messages from one business to the same person, 200 from one business and 2,000 in total, unless you set other numbers (up to 1,000, 100,000 and 1,000,000) |
| `BOOKING_LUMIN_MESSAGING_SIMULATED=1` | Staging only: messages are recorded as sent and nobody gets one |

One unit costs as much as one word piece of input at the AI provider. An answer with a few look-ups takes some ten thousand, setting up a whole business a few hundred thousand.

The assistant can do as much as the owner areas that are switched on in the same service (`BOOKING_LUMIN_OPERATING_SETTINGS`, `_OWNER_INVENTORY`, `_OWNER_CALENDAR`, `_OWNER_OPERATIONS`, `_OWNER_JOURNEY`, `_WEBSITE_ADAPTATION`, `_NOTIFICATION_AUTHORING`, `_OWNER_MEDIA`, and `_PAYMENT_CONNECTION_VISIBILITY` for a look at payment accounts). Each of them has to be set on the host; `apps/api/render.yaml` only names the one for notifications and the one for payment accounts. Outside staging they need the owner profile for production, which forbids the assistant (see above). Reading an owner's website needs `BOOKING_LUMIN_WEBSITE_DISCOVERY` and `BOOKING_LUMIN_BUSINESS_IMPORT`, and works on staging only.

**Order for the first time:** apply all migrations through 0184. 0177 to 0179 are the assistant's own, the look of the booking forms needs 0183, the covers of services 0184. (0177 lets every login that may act as `service_role` use the role `lumin_assistant`; a login that is created later needs `grant lumin_assistant to …`, and `grant authenticated to …` for the look of the booking forms, which 0183 gives to a signed-in owner only; the server names a missing one at the start as `assistant_database_not_ready`.) Then set the assistant's variables, run `npm run assistant:check`, open the assistant with a test business, then decide about messaging separately. Rolling back means removing `BOOKING_LUMIN_ASSISTANT` and `BOOKING_LUMIN_MESSAGING`: with the second one left, approved and automatic messages go on leaving. Nothing else depends on the new tables.

**Before switching messaging on:**

- Automatic messages that owners have switched on until then start at once. Bookings that were confirmed in the last six hours still get their confirmation, and reminders that were due in the last two hours still go out. Nothing is sent for anything older.
- As long as payments are only tests, anybody can make a booking on a website for nothing and type somebody else's address. That person then gets the confirmation. So switch it on when payments are real, or only for businesses that you use for tests (`sending_blocked` below stops all others).

## Limits

| | |
|---|---|
| One answer | 16 calls of the model, 40 look-ups or drafts, 4 minutes |
| Per owner | 12 questions and 90 requests a minute, 3 answers at the same time, 12 open live connections |
| Per business | 30 waiting proposals in one conversation, 200 notes |
| Per process | 20 answers at the same time, 4 database connections of its own |
| One conversation | Earlier look-ups are left out above 100,000 word pieces, and it is full at 180,000 |
| Messages | 25 on one card, and the daily limits above. Whoever has reached the limit for one person is left out of a message to several people and named on the card. Any other card that needs more than is left cannot be drafted. What is over the limit anyway, such as automatic messages, waits for a free place, for at most 12 hours (email) or 2 hours (texts and reminders), and is then marked as not sent. |

After 90 days the server erases what the assistant looked up for an answer, also in a conversation that is still used, and the text and address of every message, also on the card it was approved with. The owner can still read the questions and answers, and the assistant is told that it no longer knows them. Whole conversations go after 12 months without use. What was approved or rejected stays on record, with a title such as "Email to Maria Lopez". An opt-out is kept as a fingerprint of the address, see below.

## What Booking Lumin itself cannot do yet

Found while building the assistant. It knows these limits and says so, but only a change of the product removes them:

- The owner profile for production forbids the assistant (see "Switching it on"), the form on a website is a preview or takes test bookings, and every payment is a test. Until that changes, the assistant works on staging only.
- Equipment and event rentals, tours without "Full payment", and rentals without an answer about the driver's age can never be booked on a website (`apps/api/src/customer-runtime.ts`, the check that ends in `CAPABILITY_UNSUPPORTED`). Their forms can still collect quote requests.
- Every new version of a booking form makes the code on the owner's website useless until the owner replaces it (`0167_website_adaptation.sql`), and each website address has to be enabled by the operator (`BOOKING_LUMIN_EMBED_ORIGINS`).
- Owners are not told about a new booking.
- After a new price or name of a service its upcoming bookings can only be cancelled, not moved. A unit with upcoming bookings can only be renamed.
- A refund at the payment provider does not free the unit, and a rental that is paid back while it is out can never be recorded as returned (`apps/api/src/owner-operations.ts`).
- Services without a unit, and departures of a shared tour that overlap, can be sold twice for the same time.
- The booking form accepts phone numbers without a country code. These customers never get a text.
- A new time zone in the Portal locks the automatic messages that were saved before (`0065_notification_planner_config.sql`).
- The look that an owner saves in "Booking Form" reaches a website only when the owner takes it over there ("Website & installation", "Use saved Booking Form style"). The logo and the cover of a service never leave the Portal (`docs/BOOKING_FORM_V5.md`).
- One discount applies by itself: a seasonal price of a tour, inside its published form. There are no coupons, no prices for a weekday, and no booking that reserves several services.
- A form can collect quote requests instead of bookings. They arrive under Leads, reserve nothing and are never turned into a paid booking.
- Every owner function reads all bookings of the business, so a business with many thousands of them gets slow.
- One account can own one business (`0092_single_business_per_account.sql`).

## Running it

- `assistant_turn_finished` in the log has the outcome, the number of model calls, the units and the time of every answer. Alert on `assistant_turn_broken`, `assistant_approval_failed`, `assistant_check_failed`, `assistant_request_failed` and `assistant_model_failed`.
- `assistant_database_not_ready` and `assistant_part_not_configured` appear once at the start and say what is missing. `assistant_model_checked` with a `problem` means that no question can be answered: the key is not accepted, or the model cannot be used. Then the owner sees that the connection does not work, and the server looks again, at most once a minute, when somebody opens the assistant. `retires` is the day on which the provider takes the model away.
- A restart ends running answers as interrupted. Nothing is lost, and the owner sees Continue.
- `update lumin.assistant_profiles set sending_blocked=true where tenant_id=…` stops all messages of one business at once, also the ones that are queued.
- `outbound_message` in the log has the outcome of every message. `sent` means that the provider accepted it. There are no delivery reports yet, so later bounces are not known.
- `outbound_channel_paused` means that the provider refuses our account, sender or quota. The queue waits ten minutes and tries again, for about an hour and a half per message.
- A provider that cannot be reached is asked again after 1, 4, 16 and 60 minutes. When it was reached but its answer got lost, nobody knows whether the message left: an email is repeated with the same key, so that the provider sends it once, and a text is marked `unconfirmed` and not sent again.
- Who answers STOP to a text is remembered for all businesses, because all of them send from the same number. The provider keeps the opt-out, refuses every further text and lets the number through again after START, which only it hears of. So ours holds for 30 days and is renewed with every refusal. Before the sending number is changed, run `update lumin.message_suppressions set created_at='infinity' where reason='OPTED_OUT'`: the provider does not know the old opt-outs for a new number.

## Testing

| Command | What it proves |
|---|---|
| `npm test --workspace=@lumin/assistant` | Engine, every tool, every card, on businesses in memory |
| `npm test --workspace=@lumin/api -- assistant` | Routes, streaming, storage rules, demo, sample data. `assistant-provider.test.ts`: whole conversations through the real client of the AI provider, with a stand-in at the edge of the network (`testing/provider.ts`) that refuses whatever the provider's documentation says is refused, also reasoning that is sent again after other words |
| `npm run test:integration --workspace=@lumin/api` | On a real database: two businesses side by side, crashes, limits, and all seven kinds of business from an empty account to a cancelled booking, through the same stand-in for the provider (`assistant.integration.ts`). Then somebody who means harm tries every door (`assistant-attack.ts`): 14 kinds of people without a right to be there at every route, the ids of another business in every input that takes one, an AI that has been taken over, old and doubled approvals, sessions that end, and requests that no browser sends. A route or an input that is new and not tried there fails the test |
| `supabase/tests/assistant_tests.sql` | Nobody reaches another business, whatever the API does |
| `node --import ./apps/api/scripts/deny-external-network.mjs --import tsx scripts/assistant-acceptance.mts /path/to/playwright-core/index.mjs [story …]` | What an owner does, in the built Portal with real owner functions on a disposable PostgreSQL, in about two minutes. `wholeSetup` a business from one description, `edit`, `files`, `pictures`, `arrangeForm`, `handoff`, `travel` trips of several days with seats and a shared boat, `lifecycle` from the first words to a paid test booking on a website and its confirmation, `security` somebody who means harm, `recovery` what breaks in the middle, `comfort` and `layouts` on six screens. The answers of the AI are scripted. It runs in the browser job of `ci.yml` |
| `npm run assistant:check` | With a real key: one question |
| `npm run assistant:eval` | With a real key: every conversation with an owner in `assistant-cases.ts`, checked by code. Run it after every change of a prompt, a tool or the model. It costs money. |

## Adding something it can do

1. A **tool** (`defineTool`): `access:'read'` looks something up, `access:'propose'` returns a draft with steps. Describe when to use it and what it cannot do; that text is what the model goes by.
2. A new sort of change also needs a **kind** (`defineKind`): the command, the facts it relies on, when it is refused, how the card looks, what the business looks like afterwards (`project`, so that the next proposal can build on it), and how it is applied through the `WritePort`.
3. Add it to the area in `packages/assistant/src/areas`, extend `PracticeBusiness` if it needs new data, and mention it in `guide.ts`. The tests in `areas/index.test.ts` and `guide.test.ts` say what is missing.
4. `npm test --workspace=@lumin/api -- assistant-fixture -u` records the sample data of the front end again.
