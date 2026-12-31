import type {AssistantDomain,AssistantDomainState,AssistantDomainView,AssistantProposalKind} from '@lumin/contracts';

/**
 * What the assistant can do for each part of the product, in one table.
 *
 * It decides nothing. The tools themselves know whether a deployment has what
 * they need, and the tests compare every line with the tools, the owner
 * functions and the pages of the Portal. The screens ask it where the assistant
 * can help, the guide says with it what is real today, and docs/ASSISTANT.md
 * shows it as a table.
 *
 * The same for all of them: only the owner of the business may use it, checked
 * again with every request. Looking something up changes nothing. Whatever is
 * prepared is a card, and only the owner's Approve makes it happen, once.
 */
export interface Capability {
  title:string;
  /** Where the owner does it without the assistant. Null: the Portal has no working page for it. */
  path:string|null;
  /** Tools that look something up, tools that prepare a change, and the kinds of change that can come out of them. */
  looks:readonly string[];prepares:readonly string[];changes:readonly AssistantProposalKind[];
  /** The owner functions behind it in apps/api, the same that the Portal uses, and the switches of the deployment. */
  through:readonly string[];flags:readonly string[];
  /** What it is today where it is switched on. */
  state:Exclude<AssistantDomainState,'off'>;
  /** One sentence about how real it is. The owner and the model both read it, so nobody is called "you". */
  note:string;
  /** What the product or the assistant does not do, in the owner's words. */
  cannot:readonly string[];
  /** What happens when something goes wrong. For whoever runs it. */
  recovery:string;
  /** Questions to begin with. */
  ask:readonly string[];
}

const SETTINGS=['createOperatingSettingsApi'],INVENTORY=['createOwnerInventoryApi'],CALENDAR=['createOwnerCalendarApi'],OPERATIONS=['createOwnerOperationsApi'],
  JOURNEY=['createOwnerJourneyApi'];
const CATALOG_FLAGS=['OWNER_INVENTORY'],CALENDAR_FLAGS=['OWNER_INVENTORY','OWNER_CALENDAR'],OPERATION_FLAGS=[...CALENDAR_FLAGS,'OWNER_OPERATIONS'],
  JOURNEY_FLAGS=[...CALENDAR_FLAGS,'OWNER_JOURNEY'];
/** For everything that is applied by an approval. */
const AGAIN='Approving reads everything again. If something it relies on has changed, nothing is applied and the card says so. A repeated approval applies nothing twice.';

export const CAPABILITIES:Readonly<Record<AssistantDomain,Capability>>={
  onboarding:{
    title:'Setting up the business',path:'/',looks:['get_setup_checklist','get_business','read_website'],prepares:['propose_business_details'],
    changes:['settings.identity'],through:SETTINGS,flags:['OPERATING_SETTINGS'],state:'real',
    note:'The checklist shows what is saved and what is missing.',
    cannot:['The kind of business, the currency and the answers from the sign-up cannot be changed.'],
    recovery:'The checklist is read from the business each time, so it goes on where the work stands.',
    ask:['What is still missing before I can take bookings?','Set up my business with me, step by step.'],
  },
  services:{
    title:'Services',path:'/services',looks:['get_catalog'],prepares:['propose_new_services','propose_service_changes','propose_category'],
    changes:['inventory.service','inventory.category'],through:INVENTORY,flags:CATALOG_FLAGS,state:'real',
    note:'Saved as soon as it is approved.',
    cannot:['Services cannot be deleted, only switched off.','Duration, unit and location cannot change while bookings are still to come.'],
    recovery:AGAIN,ask:['Which services do I have, and what do they cost?','Add a new service.'],
  },
  pricing:{
    title:'Prices, extras and questions',path:'/services',looks:['get_catalog'],prepares:['propose_service_changes'],
    changes:['inventory.service'],through:INVENTORY,flags:CATALOG_FLAGS,state:'real',
    note:'New prices count for new bookings only.',
    cannot:['There are no coupons and no prices for a weekday. Only tours can have a seasonal discount.'],
    recovery:AGAIN,ask:['Change the price of this service.','Which extras could I offer with it?'],
  },
  packages:{
    title:'Packages and trips of several days',path:'/services',looks:['get_catalog','get_schedule','check_availability'],prepares:['propose_new_services','propose_service_changes','propose_hours','propose_package_dates'],
    changes:['inventory.service','calendar.schedule','calendar.dates'],through:[...INVENTORY,...CALENDAR],flags:CALENDAR_FLAGS,state:'real',
    note:'One price for each guest or for the group, up to 7 days.',
    cannot:['One booking cannot reserve several services together.','A combined trip is only a plan that nobody can book.'],
    recovery:AGAIN,ask:['Create a package of several days.','Sell this trip only from June to August.'],
  },
  availability:{
    title:'Opening hours and availability',path:'/calendar/availability',looks:['get_schedule','check_availability'],prepares:['propose_hours','propose_closure','propose_reopening'],
    changes:['calendar.schedule','calendar.block','calendar.unblock'],through:CALENDAR,flags:CALENDAR_FLAGS,state:'real',
    note:'Hours count for new bookings only.',
    cannot:['One day cannot have two time spans, and hours end at midnight.','Closures cannot repeat by themselves.'],
    recovery:AGAIN,ask:['Why can nobody book tomorrow?','Close the business for a holiday.'],
  },
  resources:{
    title:'Cars, boats, crews and other units',path:'/services/resources',looks:['get_catalog'],prepares:['propose_new_units','propose_unit_changes','propose_category'],
    changes:['inventory.resource','inventory.category'],through:INVENTORY,flags:CATALOG_FLAGS,state:'real',
    note:'The calendar counts what can be booked only once at a time.',
    cannot:['Units cannot be deleted, only switched off.','A unit with bookings still to come can only be renamed.'],
    recovery:AGAIN,ask:['Which services use this unit?','Add another crew.'],
  },
  media:{
    title:'Pictures of services',path:'/media',looks:['list_pictures'],prepares:['propose_service_pictures'],
    changes:['media.cover'],through:['createOwnerMediaApi'],flags:[...CATALOG_FLAGS,'OWNER_MEDIA'],state:'real',
    note:'The owner adds pictures. The assistant only knows their descriptions.',
    cannot:['The assistant cannot see, add, edit or delete pictures.','A cover is shown in the Portal and in previews, not on a website.'],
    recovery:AGAIN,ask:['Which services have no picture?','Choose a cover for each of my services.'],
  },
  workforce:{
    title:'Staff',path:null,looks:[],prepares:[],
    changes:[],through:[],flags:[],state:'missing',
    note:'Crews are units. Staff have no accounts or shifts.',
    cannot:['Staff cannot sign in, and there are no shifts, hours or wages.'],
    recovery:'Nothing is changed by the assistant.',ask:[],
  },
  journey:{
    title:'Booking form: steps and publishing',path:'/booking-journey',looks:['get_booking_form'],prepares:['propose_booking_form','propose_earlier_form'],
    changes:['journey.save','journey.publish','journey.rollback'],through:JOURNEY,flags:JOURNEY_FLAGS,state:'test',
    note:'Drafts and versions are saved. On a website only for tests.',
    cannot:['In the editor, "Arrange with AI" only groups the steps that exist.','A form takes bookings or quote requests, not both.','Publishing cannot be taken back, only replaced.'],
    recovery:AGAIN,ask:['Show all choices on one card.','Let customers ask for a quote instead of booking.'],
  },
  form_design:{
    title:'Look of the booking forms',path:'/embed',looks:['get_form_look'],prepares:['propose_form_look'],
    changes:['appearance.save'],through:['createBookingAppearanceApi'],flags:JOURNEY_FLAGS,state:'real',
    note:'One look for all forms. Saving it changes nothing published.',
    cannot:['Own styles and code cannot be added.','A website keeps its look until the owner takes the new one over.'],
    recovery:AGAIN,ask:['How do my booking forms look now?','Make my booking forms minimal, with round buttons.'],
  },
  website:{
    title:'Booking form on the website',path:'/booking-journey',looks:['get_website','read_website'],prepares:['propose_website'],
    changes:['website.profile','website.install'],through:['createWebsiteApi'],flags:[...JOURNEY_FLAGS,'WEBSITE_ADAPTATION'],state:'test',
    note:'A preview, or test bookings where support has allowed them. Nobody can really book or pay.',
    cannot:['The code has to be put on the website by hand.','The assistant does not change the website itself.'],
    recovery:AGAIN,ask:['How do I put the form on my website?','Why does the form not show on my website?'],
  },
  calendar:{
    title:'Calendar',path:'/calendar',looks:['list_bookings','get_schedule','check_availability'],prepares:['propose_booking_action','propose_closure','propose_reopening'],
    changes:['bookings.action','calendar.block','calendar.unblock'],through:[...CALENDAR,...OPERATIONS],flags:OPERATION_FLAGS,state:'real',
    note:'Bookings, closures and maintenance, by day or week.',
    cannot:['Nothing can be dragged.','There is no connection to Google Calendar or Outlook.'],
    recovery:AGAIN,ask:['What does my week look like?','When is this unit free?'],
  },
  bookings:{
    title:'Bookings',path:'/bookings',looks:['list_bookings','get_booking','find_new_times'],prepares:['propose_booking_action'],
    changes:['bookings.action'],through:OPERATIONS,flags:OPERATION_FLAGS,state:'real',
    note:'Moves, cancellations and notes are saved.',
    cannot:['Nobody can make a booking for a customer or change its price.','A cancellation cannot be undone, and it pays nothing back.'],
    recovery:AGAIN,ask:['Which bookings do I have today?','Move this booking to another time.'],
  },
  customers:{
    title:'Customers',path:'/customers',looks:['list_bookings','get_booking'],prepares:['propose_message'],
    changes:['messages.send'],through:OPERATIONS,flags:OPERATION_FLAGS,state:'real',
    note:'A customer appears with the first booking.',
    cannot:['Customers cannot be added, changed, deleted or exported.'],
    recovery:AGAIN,ask:['What has this customer booked?','Write to this customer about the next visit.'],
  },
  leads:{
    title:'Enquiries',path:'/leads',looks:['list_enquiries'],prepares:['propose_enquiry','propose_enquiry_action'],
    changes:['leads.action'],through:OPERATIONS,flags:OPERATION_FLAGS,state:'real',
    note:'Entered by hand, or sent with a form for quote requests.',
    cannot:['An enquiry reserves nothing, and nobody is told when one arrives.','It cannot be edited or deleted, only closed.'],
    recovery:AGAIN,ask:['Which enquiries are still open?','Enter a new enquiry.'],
  },
  payments:{
    title:'Payments',path:'/payments',looks:['get_booking','get_sales','get_payment_accounts'],prepares:[],
    changes:[],through:[...OPERATIONS,'createOwnerPaymentConnectionsReader'],flags:[...OPERATION_FLAGS,'PAYMENT_CONNECTION_VISIBILITY'],state:'test',
    note:'Every payment is a test. No money moves.',
    cannot:['Nobody can be charged or paid back here. Refunds are made at the payment provider.','The assistant never connects or changes a payment account.'],
    recovery:'The assistant only reads payments. A payment whose result is not known is never repeated.',ask:['Which bookings are paid?','Is my payment account connected?'],
  },
  communications:{
    title:'Emails and texts',path:'/settings/notifications',looks:['list_messages','get_automatic_messages'],prepares:['propose_message','propose_automatic_messages'],
    changes:['messages.send','messages.automatic'],through:['createNotificationPlannerConfigApi','messagingConfiguration'],flags:['NOTIFICATION_AUTHORING','MESSAGING'],state:'real',
    note:'Every message is shown before it leaves.',
    cannot:['No advertising, no messages to people without a booking or enquiry, no WhatsApp.'],
    recovery:'A message that waits can be stopped. One that may have left is never sent again by itself.',
    ask:['Send a confirmation after every booking.','What did my customers get last week?'],
  },
  documents:{
    title:'Invoices and documents',path:null,looks:[],prepares:[],
    changes:[],through:[],flags:[],state:'missing',
    note:'There are no real invoices, contracts or signatures.',
    cannot:['Real invoices are written elsewhere.','A booking has a test receipt, none with a deposit or once cancelled.','If the booking offers a separate test invoice, the owner can issue or print it.','For simulated payments only. It never collects money or sends an invoice.'],
    recovery:'Nothing is changed by the assistant.',ask:[],
  },
  analytics:{
    title:'Sales figures',path:'/analytics',looks:['get_sales'],prepares:[],
    changes:[],through:OPERATIONS,flags:OPERATION_FLAGS,state:'test',
    note:'Booked value, not money received.',
    cannot:['No costs, profit, tax report or export.'],
    recovery:'Figures are added up again from the bookings each time.',ask:['How much was booked this month?','Which service is booked most?'],
  },
  settings:{
    title:'Business details and locations',path:'/settings',looks:['get_business'],prepares:['propose_business_details','propose_location'],
    changes:['settings.identity','settings.location'],through:SETTINGS,flags:['OPERATING_SETTINGS'],state:'real',
    note:'Saved as soon as it is approved.',
    cannot:['The time zone is fixed once services, units or hours exist.','Payment accounts, team, sign-in and security are not touched.'],
    recovery:AGAIN,ask:['Is anything missing in my business details?','Add a location.'],
  },
};
export const DOMAINS=Object.keys(CAPABILITIES) as AssistantDomain[];

/** Tools that belong to the assistant itself and not to a part of the product. */
export const OWN_TOOLS:readonly string[]=['how_to','get_proposals','withdraw_proposal','read_notes','propose_note','propose_note_removal'];

/** What holds for this deployment. `sending`: what happens to emails and texts here. */
export function capabilitiesHere(tools:readonly {name:string}[],sending:'connected'|'simulated'|'not_connected'):AssistantDomainView[]{
  const here=new Set(tools.map(tool=>tool.name)),any=(names:readonly string[])=>names.some(name=>here.has(name));
  return DOMAINS.map(domain=>{
    const {title,path,looks,prepares,state,note,cannot,ask}=CAPABILITIES[domain],look=any(looks),prepare=any(prepares),used=looks.length+prepares.length>0;
    const off=used&&!look&&!prepare,mute=domain==='communications'&&sending==='not_connected';
    return {domain,title,path,look,prepare,
      state:off||mute?'off':domain==='communications'&&sending==='simulated'?'test':state,
      note:off?'This is not switched on here yet.':mute?'The sending service is not connected, so nothing can be sent yet.'
        :domain==='communications'&&sending==='simulated'?'Test connection: messages are recorded, and nobody gets one.':note,
      cannot:[...cannot],ask:look||prepare?[...ask]:[]};
  });
}

const STATE:Record<Capability['state'],string>={real:'real',test:'only a test',manual:'only the owner',missing:'does not exist'};
/** One line for each part, for the guide. */
export const todayLines=()=>DOMAINS.map(domain=>'- '+CAPABILITIES[domain].title+': '+STATE[CAPABILITIES[domain].state]+'. '+CAPABILITIES[domain].note).join('\n');
/** The table in docs/ASSISTANT.md. */
export function capabilityTable():string{
  const code=(names:readonly string[],from='')=>names.length?names.map(name=>'`'+from+name+'`').join(', '):'—';
  return ['| Part | Page | Looks up | Prepares | Change after Approve | Owner function | Switches (`BOOKING_LUMIN_…`) | Today | Not possible | When something goes wrong |',
    '|---|---|---|---|---|---|---|---|---|---|',
    ...DOMAINS.map(domain=>{
      const {title,path,looks,prepares,changes,through,flags,state,note,cannot,recovery}=CAPABILITIES[domain];
      return '| '+[title,path?'`'+path+'`':'—',code(looks),code(prepares),code(changes),code(through),code(flags),STATE[state]+'. '+note,cannot.join(' '),recovery].join(' | ')+' |';
    })].join('\n');
}
