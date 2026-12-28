import {z} from 'zod';
import {ASSISTANT_CONTROLS,ASSISTANT_LIMITS as LIMIT} from '@lumin/contracts';
import {todayLines} from '../capabilities';
import type {AreaModule} from '../kinds';
import {defineTool} from '../types';
import {WAY_OUT} from './business';

/**
 * What the assistant knows about the product itself. Every sentence was checked
 * in the code, so a change of the product has to change it here as well.
 *
 * The texts speak to the model: "you" is the assistant. Tools are named in
 * brackets, for the model only. Double quotes are used for one thing only: names
 * that the owner sees in the Portal. `portal` repeats them, and the test looks
 * each one up in the Portal's source.
 */
interface Entry {title:string;portal:readonly string[];text:string}

export const GUIDE={
  portal_screens:{
    title:'Where to find what in the Portal, screen by screen',
    portal:['Home','Calendar','Bookings','Customers','Leads','Booking Form','Services','Scheduling','Resources','Equipment & inventory','Media library',
      'Booking Journey','Availability','Check a time','Payments','Analytics','Integrations','Settings','Operator AI','This section is not available yet.'],
    text:`The menu of the Portal, from top to bottom:
- "Home": the next bookings, the booked value of the next seven days and the latest activity.
- "Calendar": bookings, closures and maintenance by day or week. It is for looking, nothing can be dragged there.
- "Bookings": find a booking, open it, move or cancel it, add a note, run the day.
- "Customers": everybody who has booked, with phone number, email address and bookings.
- "Leads": enquiries.
- "Booking Form": how the forms look for customers, see the topic form_design.
- "Services": everything customers can book. Each service opens with its price, its "Scheduling" and the way to its form.
- "Resources": the units, such as cars, boats and crews ("Equipment & inventory"), and the pictures ("Media library").
- "Booking Journey": the steps and questions of each form, publishing it and connecting the website.
- "Availability": opening hours, special dates, booking limits, closures and maintenance, and "Check a time".
- "Payments": the payments of bookings, and test accounts of payment companies.
- "Analytics": booked value by period and service.
- "Integrations": the state of the test connections.
- "Settings": business details, locations, and the connections for payments, calendar and messages.
- "Operator AI": this chat on a page of its own, with your settings, your notes, the decisions and the sent messages.
  On every other page the button "Operator AI" at the bottom right opens the same chat beside it. Then you know which page that is.
An owner sees only what is switched on for the business. A page that says "This section is not available yet." is not finished. Nothing can be done there.
The owner can do nearly everything in the Portal that you can prepare. Writing to customers and reminders are possible only with you.`,
  },
  what_works_today:{
    title:'What is real today, what is only a test, what only the owner can do, and what does not exist',
    portal:[],
    text:`Say it plainly when something is only a test. What is switched on for this business is in get_setup_checklist.
${todayLines()}`,
  },
  first_steps:{
    title:'Setting up a business: the right order, and what each of the seven kinds of business needs',
    portal:[],
    text:`The order: 1 business details and time zone, 2 locations, 3 units, 4 services with prices, 5 opening hours,
6 a published booking form for each service, 7 the website, 8 automatic confirmations. get_setup_checklist shows what is missing.
You can prepare every step. Only the owner can put the code on the website. What it can do today is in the topic website.
The time zone comes first, because the first service, unit or opening hours fix it for good.
Opening hours are needed twice, for the business and for every service. Until both are saved nothing can be booked.
Pictures and the look can come at any time, see the topics photos_and_logo and form_design.
What each kind of business needs:
- Car detailing: the shop as location if customers come to it, and a package with vehicle types or a plain appointment.
- House cleaning: a service for each size of home, and a form that asks for the address. No location is needed.
- Junk removal: the same, with a service for each size of load.
- Vehicle rental: the pickup location, every car as a unit with plate and mileage, a category for interchangeable cars,
  and a rental for each car or category.
- Equipment rental and event rental: the pickup location, every item as a unit, a rental for each kind of item, and opening hours.
  With these you can say what is free (check_availability), keep enquiries, and block an item that is promised to somebody
  (propose_enquiry, propose_closure). Nobody can book it on a website yet, so the form, the website and confirmations have no effect
  and can wait, see the topic nobody_can_book.
- Tours and experiences: boats, vehicles or tables as units, then shared trips, private trips or rentals. Rentals need a location too.
Crews and bays come along with the first services, see the topic crews.`,
  },
  business_details:{
    title:'Business name, phone, email, language and time zone, and what can never be changed',
    portal:['Settings','Business','Edit business','Locale','Booking defaults'],
    text:`The business details are the name, phone, email, website, language and time zone.
You can change them (propose_business_details). In the Portal: "Settings", "Business", "Edit business".
- Phone: required, with + and the country code. Every text message ends with it.
- Email: this is where replies of customers arrive. Without it you cannot write emails to them.
- Language ("Locale", for example en-US or es-MX): the language and date format of messages, unless you choose another one.
- Website: only information. The booking form is connected for each service, see the topic website.
- Time zone: all opening hours and bookings follow it. It can change only until the first service, unit, opening hours, closure or test calendar exists.
  After that nobody can change it in the Portal, so let the owner check it before anything else.
A new name, phone number or email address does not take booking forms offline. New messages use them right away.
Fixed since the day the business was created: the kind of business, the currency and the answers of the setup, such as
the minimum driver age of a vehicle rental and the payment policy of tours. get_business shows them. The owner cannot change them.
"Booking defaults" under "Settings" are only starting values for the booking limits of new services.
They change nothing that exists, and you cannot change them.`,
  },
  locations:{
    title:'Locations: when one is needed, changing them and switching them off',
    portal:['Settings','Locations','Add location','Edit location','Deactivate','Pickup location','Departure point'],
    text:`A location is a place the business works from, such as a shop, an office, a pickup place or a departure point.
You can add and change locations (propose_location). In the Portal: "Settings", "Locations", "Add location" or "Edit location".
Rentals need one, because customers pick up and return there. For everything else it is optional.
Cleaning, junk removal and mobile work do not need one.
A service has one location. For the same service in a second place, propose a copy of it with the place in its name.
A service with a location only uses units that belong to the same location.
On the form and in messages customers see the name of a location, never its address.
If they have to find the place, put what they need into the name, such as the street, or into a note on the form.
Locations cannot be deleted, only switched off ("Deactivate"). That is refused while a service or unit that is switched on uses it.
Address and role cannot change while bookings are still to come there. The name can.
A new name takes the published forms that use the location offline, a new address does not. The same proposal publishes them again by itself.
The role, such as "Pickup location" or "Departure point", is only a label.
A location has no opening hours of its own. Set them for the business, the services or the units.`,
  },
  services_and_prices:{
    title:'Services: kinds, prices, tax, duration, and what can change while bookings exist',
    portal:['Services','Add service','Open details','Edit','Deactivate'],
    text:`A service is something customers can book. You can create, copy and change services (propose_new_services, propose_service_changes).
In the Portal: "Services", "Add service". To change one: "Open details", "Edit". Only you can copy one.
The kinds are appointments (detailing, cleaning, junk removal), detailing packages, rentals (vehicles, equipment, events, tours),
and shared or private trips (tours).
The price is for one job, one period of a rental such as a day, one guest of a shared trip, or a whole private trip.
Extras and answers can add to it. Tax is a percentage on top. Only rentals can have a deposit. A price of 0 cannot be booked.
The duration is fixed, from 5 minutes to 24 hours, for shared and private trips up to 7 days. Another duration is another service.
Customers do not see the description on the booking form. What they must know belongs in the name or a note on the form.
A change keeps the service with its form, its pictures and its bookings. Never create it again just to change it.
Services cannot be deleted, only switched off ("Deactivate").
While bookings are still to come:
- Price, name, description, tax, extras and questions can change. Existing bookings keep what was agreed.
  But if their price or a name on their bill would now be different, they can no longer be moved, only cancelled.
- Duration, unit, location, guest limit, vehicle types and switching off are refused until those bookings are over or cancelled.
  Or propose a copy and switch the old one off later.
While a customer is booking a service, changes to it are refused for about ten minutes.
A change takes the published form offline. The same proposal publishes it again.
Not possible: a price for a weekday or a longer stay. Propose a copy. For a season see the topic discounts.`,
  },
  extras_and_questions:{
    title:'Extras, and questions whose answers change the price',
    portal:['Services','Open details','Edit','Add add-on','Add question'],
    text:`Extras are things a customer can add, such as wax, a child seat or a cooler. Each has a name and a fixed price.
A customer can take each extra once. It is charged once for the booking, not for each guest, hour or day.
Extras have no stock, so they never sell out.
Questions can change the price too. There are three kinds: choose one answer, choose several, or enter a number with a price for each piece.
Every answer can add an amount. No answer can make the booking cheaper.
A service can have up to 20 extras and 20 questions. A detailing package can have up to 5 extras.
You can add, change and remove them by name (propose_service_changes).
In the Portal: "Services", "Open details", "Edit", then "Add add-on" or "Add question".
Things that are counted, such as 3 chairs, 4 rooms or 80 square metres: use a question with a number.
Questions never change the duration. If more rooms take more time, create a service for each size.
Questions that only collect information, such as a gate code or a flight number, belong on the booking form, see the topic booking_form.
A change takes the published form offline. The same proposal publishes it again by itself.`,
  },
  cleaning_and_junk_removal:{
    title:'House cleaning and junk removal: sizes, address, crews, travel, regular visits',
    portal:[],
    text:`Both kinds of business sell appointments: one service has one price and one duration.
Offer each size as its own service, such as two rooms or half a truck load. A question can add to the price, but never to the time.
Address: the booking form does not ask for it by itself. The first form you prepare asks for the service address and makes the phone number required.
If the owner made the form in the Portal, look whether it has such a question (get_booking_form).
Crews: every service has to use the crews that do the work, or the same people can be booked twice.
You take care of that together with the first service, see the topic crews.
Time on the road is set for each service and is the same for every job, see the topic booking_limits.
Nobody checks whether an address is inside the area. Add a note with the area to the form. The owner can cancel a booking from too far away.
Regular visits, such as every two weeks, cannot be booked in one go. Customers book each visit on its own.
Photos of the home or the junk cannot be added to the form. Customers can send them as a reply to an email.`,
  },
  detailing:{
    title:'Car detailing: vehicle types, mobile work and the service area',
    portal:['Services','Add service','Detailing package','Package options','Service mode','Service area','Mobile surcharge','Add vehicle type'],
    text:`A detailing package has one price, one duration, up to 5 vehicle types and up to 5 extras.
A vehicle type is a percentage of the whole price, for example sedan 100 and SUV 130. So extras, answers and the mobile surcharge cost more for the SUV too.
The duration is the same for every vehicle type. If an SUV takes longer, use the longer time or create a second package.
The work is done mobile, in the shop or both. With both, the customer chooses.
Mobile work needs a service area and can have one surcharge. It is the same for every distance.
The address a customer enters has to end with exactly the words of the service area. The form tells them so.
With the area Miami, the address 12 Main Street, Miami is accepted, but 12 Main Street, Miami, FL 33101 is refused.
So keep the area short and write it the way customers write it. For a second area propose a copy of the package.
Bays, technicians and crews are units. Link every package to them, or the same bay can be booked twice, see the topic crews.
Travel time belongs to the booking limits, see the topic booking_limits.
A plain appointment is simpler: one price, no vehicle types and no question for the address.
You can create and change all this (propose_new_services, propose_service_changes).
In the Portal: "Services", "Add service", "Detailing package".
Under "Package options" are "Service mode", "Service area", "Mobile surcharge" and "Add vehicle type".`,
  },
  units:{
    title:'Units (cars, boats, crews, bays), categories, and why the same unit can be booked twice',
    portal:['Resources','Equipment & inventory','Add resource','Services','Categories','Exclusive','Shared capacity','Deactivate'],
    text:`A unit is something that can only be in one place: a car, a boat, a bay, a crew, a technician. The Portal calls units "Resources".
You can create and change units and categories (propose_new_units, propose_unit_changes, propose_category).
In the Portal: "Resources", "Equipment & inventory", "Add resource". Categories are under "Services", "Categories".
A unit takes one booking at a time ("Exclusive"), or it has places that several bookings share ("Shared capacity"), such as 12 seats or 3 jobs.
A category holds interchangeable units, such as three small cars. They must have the same type and location and be booked in the same way.
A service is linked to one unit or to one category, and that cannot change while its bookings are still to come.
So use a category if more of the same may come later, even if there is only one today. A new unit can join it at any time.
Only shared trips cannot use a category.
Customers see the name of each free unit next to the time, so choose names they may read.
Why something is booked twice: a service only knows its own bookings and the units it is linked to.
If one crew does two services and is not linked to both, both can be sold for the same time. Link every service to the units that do the work.
For crews, technicians and bays see the topic crews.
A boat that is sold by the seat and also as a whole needs two units, because a unit is one or the other.
The two do not know about each other. Give them different hours, or block one when the other is booked (propose_closure).
A unit with bookings still to come can only be renamed. Not even its number of places can change.
If a car breaks down, move or cancel its bookings first.
Units cannot be deleted, only switched off ("Deactivate") or put under maintenance.`,
  },
  crews:{
    title:'Crews, technicians and bays: one shared crew or one for each team, one more team later, who does which job',
    portal:[],
    text:`Cleaning, junk removal and detailing need crews, technicians or bays for the work. They are units, see the topic units.
Every service has to use them. Otherwise two services can be sold for the same people at the same time.
With the first services you also create one shared crew or bay with the number of jobs it can do at the same time (propose_new_services).
Somebody who works alone has one crew that does one job at a time.
The services use a category with this crew in it, so more crews can join later. There is no need to ask about that beforehand.
One more crew: add it to the category (propose_new_units), also while there are bookings.
Then raise the jobs at the same time of each service (propose_hours), see the topic booking_limits.
With a shared crew a booking does not say who does the job. To see that, give every crew a unit of its own in the category.
Customers then see the names of the crews that are free and choose one.
While bookings are still to come, the number of jobs of a crew cannot change, and a service cannot change to another crew or to a category.
If a service uses a crew without a category, for example one from the Portal, another crew can only help once those bookings are over.
Until then only a copy of the service with a new crew of its own is possible.
Another crew for a booked job: move the booking before it starts (propose_booking_action). This needs a category.
A crew that is away for some days: mark it as unavailable (propose_closure). A shared crew is then away as a whole.`,
  },
  rentals:{
    title:'Rentals of cars, equipment and event items: price by the hour, day or week, deposit, pickup and return',
    portal:['Services','Add service','Date-range rental'],
    text:`A rental has one price for a period (an hour, a day, a week or other), a shortest and a longest length and, if wanted, a deposit.
You can set it up (propose_new_services). In the Portal: "Services", "Add service", "Date-range rental". There only hours and days can be chosen.
It needs a location and a unit or a category. Customers choose the dates, a start time and one of the free units.
One booking is one unit. For ten tents a customer books ten times, or a set of ten is one unit.
The deposit is paid together with the price and is not taxed. Booking Lumin never pays it back by itself, see the topic payments_and_refunds.
A longer rental is not cheaper per day. For that create a second one with a lower price and a shortest length of, say, 7 days.
Pickup and return are at the same location and within the opening hours. A rental by the day ends at the time it began (an hour off if the clocks change).
In between it may stay out, also on closed weekdays. But a closure on any day of a rental prevents it.
A day without pickup and return is possible every week through the opening hours, but not for a single date.
The turnaround is the cleaning time between two rentals.
Recording pickup and return: see the topic running_the_day. Longer or shorter afterwards: see the topic moving_and_cancelling.
On a website a rental can only be booked if the question about a minimum driver age was answered at sign-up. Equipment and event rental are
never asked. ${WAY_OUT}
There is no delivery, damage report, insurance or licence check. Delivery can be an extra, and the form can ask for the address.`,
  },
  tours:{
    title:'Tours and experiences: shared and private trips, departures, prices for children',
    portal:['Shared departure','Private reservation'],
    text:`One business can offer all kinds of trips. The kind is chosen for each service (propose_new_services).
- Shared trip ("Shared departure"): a price for each guest, up to a guest limit.
  It needs one unit with at least as many shared places, such as a boat with 12 seats.
- Private trip ("Private reservation"): one price for the group, up to a guest limit.
  It needs a unit that takes one booking at a time, or a category of them.
- Rental, such as jet skis by the hour: see the topic rentals.
- Packages, trips of several days and combined trips: see the topic packages.
Departures come from the opening hours and the distance between start times. You only need the times to set both (propose_hours).
Example: a boat leaves at 9:00 and 14:00 for 3 hours. The service is open from 9:00 to 17:00, with a start every 5 hours.
For a shared trip the distance must not be shorter than the trip. Otherwise the free seats are sold again while the boat is still out.
Departures without a regular distance: create one service for each departure.
Cheaper for children: take the child price for each guest and add a question for the number of adults with the difference as the price for each.
A seasonal price then only lowers the child price.
There is no smallest number of guests. If too few book, the owner has to cancel.
Guests are only counted. The booking form can ask for names or ages.
On a website tours can only be booked if full payment was chosen as the payment policy at sign-up, and rentals only if the question
about a minimum driver age was answered. ${WAY_OUT}`,
  },
  packages:{
    title:'Packages and trips of several days, only on certain dates, combined trips, and what is only a plan',
    portal:['Services','Scheduling','Limit package dates','Package outline'],
    text:`A package that customers can book is one service with one price: for each guest (shared trip) or for the whole group (private trip).
What it includes belongs in its name or in a note on the form. What costs more is an extra or a question, see the topic extras_and_questions.
Several days: a trip can last up to 7 days. The time counts without a break, nights too. So the business has to be open around the clock
while it is under way. When it leaves, such as only on Fridays at 8:00, are its departures (propose_hours). It has to be back before the day
it leaves again. The boat, the vehicle or the places are taken for the whole time, and check_availability takes that into account.
Longer than 7 days is possible only as a rental.
Only on certain dates, such as June 1 to August 31: propose_package_dates. The whole trip has to fit between them.
In the Portal: the service in "Services", then "Scheduling", "Limit package dates".
Cheaper in one season: a seasonal discount, see the topic discounts. For any other price in another season create a second package
with dates of its own. Link both to the same units, or the same boat is sold twice.
A package that customers only ask about instead of paying: its form can collect quote requests, see the topic enquiries.
"Package outline" is something else: a plan with a name and a description. It has no price and no times, and nobody can ever book it.
Tell the owner plainly which of the two they have. To sell what is in an outline, create a shared or private trip.
Not possible:
- Discounts for booking early, for a longer trip or for a bigger group.
- One booking that reserves several things together, such as a boat, a hotel and a transfer. Sell them as one trip, and the owner arranges the rest.
  Or customers book each one.`,
  },
  hours_and_closures:{
    title:'Opening hours, special dates, closures and maintenance: which one to use, lunch breaks, holidays',
    portal:['Availability','Services','Scheduling','Hours and limits','Add special date','Save schedule','Closures and maintenance','Add block','Remove block'],
    text:`Opening hours repeat every week: one time span for each weekday, for the business, each service and, if needed, a unit.
A booking has to fit into all of them. A service without hours of its own follows the business, but it must be saved once, with its booking limits.
A special date replaces the hours on one date, such as open on a Sunday. A service with hours of its own needs one too.
A closure blocks a time on certain dates, such as a holiday, for the business or for one service.
A unit gets maintenance or unavailable instead, such as a car in the workshop.
You can prepare this (propose_hours, propose_closure, propose_reopening).
In the Portal: "Availability", or for one service "Services", "Scheduling". "Hours and limits" has "Add special date" and "Save schedule".
"Closures and maintenance" has "Add block" and "Remove block".
New hours and closures count for new bookings. Existing bookings stay as they are, and while one of them does not fit, the change is refused.
Prepare moving or cancelling it first.
New hours take published forms offline, closures do not. The same card publishes them again, and a website then needs new code.
Not possible:
- A daily lunch break or two time spans on one day. For a short time close it day by day, ${LIMIT.stepsPerProposal} on one card, up to the last day that can be booked.
  For good use two services with the same units, price and duration. The present one gets the morning as its own hours (propose_hours),
  a new one the afternoon and a form of its own.
- Hours past midnight. They end at midnight at the latest. The rest needs hours on the next day, which then has no others.
- Closures that repeat, or public holidays by themselves.
- New hours from a later date on. Change them on that day.
- Closing only a rental counter. A closure blocks whole rentals.`,
  },
  booking_limits:{
    title:'Notice, how far ahead customers can book, start times, time between jobs, jobs at the same time',
    portal:['Availability','Booking limits','Lead time (minutes)','Booking horizon (days)','Slot interval (minutes)','Setup (minutes)','Cleanup (minutes)',
      'Travel (minutes)','Capacity','Check a time'],
    text:`These limits belong to each service and are saved together with its hours (propose_hours).
In the Portal: "Availability", choose the service, "Booking limits".
- Notice ("Lead time (minutes)"): how long before the start customers can still book.
- Booking window ("Booking horizon (days)"): how far ahead they can book, 1 to 365 days. It has to be longer than the notice.
- Distance between start times ("Slot interval (minutes)"), counted from opening. Opening at 8:00 with 30 minutes gives 8:00, 8:30, 9:00.
- Time before and after a job ("Setup (minutes)", "Cleanup (minutes)") and on the road ("Travel (minutes)", counted before and after).
  The unit is busy then, and customers do not see it. This time has to fit into the opening hours too.
  So the first start can be later than opening, and the last job ends before closing.
  For the drive from one job to the next use the time after a job. Then the first job can still start at opening.
- Jobs at the same time ("Capacity"): how many bookings of this service may overlap. For a shared trip it is the number of places.
  Linked units limit it as well, and the smaller number counts. Somebody who works alone has one. For rentals only the number of units counts.
There is no limit for a whole day. Choose the hours, the duration and the start times so that no more jobs fit.
While bookings are still to come, notice, window and start times can change.
The time before, after and on the road cannot, and the jobs at the same time can only go up.
A change takes the published form offline. The same proposal publishes it again by itself.
Why is a time not offered? check_availability says it. In the Portal: "Check a time".`,
  },
  booking_form:{
    title:'The booking form: steps, questions, publishing, versions, and why a change takes it offline',
    portal:['Booking Journey','Offering','Save draft','Publish','Confirm publication','Test Journey','Version History','Rollback','Arrange with AI','Use selected arrangement'],
    text:`Every service has its own booking form. The steps for date, price, contact details and payment are fixed. Their wording can change.
Name and email are required. Phone can be optional. Customers need no account.
Add up to 10 questions or notes after phone. Answers are free text. Show them to everyone or only for mobile work, shop work or groups above a guest count.
To group the steps as one card, guided or compact, use propose_booking_form with arrange_steps, one saved service and publish false.
Or with a preview: "Booking Journey", "Arrange with AI", "Use selected arrangement", "Save draft".
A form can also take quote requests instead of bookings, see the topic enquiries.
In the Portal: "Booking Journey", choose the service under "Offering", then "Save draft", "Publish", "Confirm publication".
"Test Journey" shows the form and books nothing.
Saving, publishing and the website are three things. Nobody sees a saved draft. Publishing makes it the current form.
A website shows a new version only with new code on the page, see the topic website. How it looks is separate too, see the topic form_design.
Publishing requires an active service and saved business and service hours.
Changes to the service, its units, hours or location name take the form offline. A proposal publishes it again.
After a manual edit, publish it in the Portal or with propose_booking_form.
Closures and bookings never take a form offline.
Restore earlier questions and texts with propose_earlier_form. Current prices, hours and units stay.
In the Portal ("Version History", "Rollback") this works only while service, units and hours are the same as when it was published.
Publishing cannot be taken back. To stop new bookings, switch the service off, or enter a closure if bookings are still to come.`,
  },
  form_design:{
    title:'How the booking forms look: colours, font, layout, corners, saved themes, and what saving a design changes',
    portal:['Booking Form','Advanced appearance','Save design','Save as reusable theme','Test journey','Install & share','Centered card','Split layout','Calendar first','Service catalog','Booking Journey',
      'Website & installation','Use saved Booking Form style','Save style','Booking type','Request only'],
    text:`"Booking Form" in the menu sets the look, not the steps. There is one look for all booking forms of the business.
It covers the style, main colour, font, layout, width, corners, buttons, fields, calendar, progress bar and motion, with a preview of the chosen service.
You can read and change all of it (get_form_look, propose_form_look), also what is under "Advanced appearance". Own styles or code are not possible.
- "Save design" keeps the look for the business. It changes no form that is published or on a website.
- "Save as reusable theme" keeps a look under a name, to use it again later.
- "Test journey" plays the form through with sample times. It books nothing and takes no payment.
- "Install & share" shows what is missing to publish the service and leads to its website.
Steps, questions, services, prices and times never change there, see the topic booking_form.
"Centered card" and "Split layout" fit every service. "Calendar first" and "Service catalog" fit none of the forms of today.
A form with all services to choose from does not exist, because every form belongs to one service.
To bring the look to a website: "Booking Journey", choose the service, "Website & installation", "Use saved Booking Form style", check it, "Save style".
That takes over colour, font, corners, fields, shadow and motion. Photos and the calendar style stay with the service, see the topic photos_and_logo.
You can also set the colours and fonts of a form on a website directly (propose_website).
A form without payment: under "Booking type" some owners can choose "Request only". Customers then ask for a time, and nothing is reserved.
It needs a service with the price 0, no tax, no extras and at least one question. You cannot prepare it.`,
  },
  website:{
    title:'Putting the booking form on a website: address, look, code, and who has to do what',
    portal:['Booking Journey','Website & installation','Copy preview code','Copy test booking code','Import Framer style'],
    text:`The form is shown on the owner's website. Each service is connected to one address. There is no booking page without a website.
Only this form is connected. You cannot connect buttons, calendars, prices or cards that the page already has.
1. Publish the booking form.
2. Set the address and the look, and connect (propose_website). read_website, if you have it, shows its look.
3. The owner copies the code and puts it on the page. You cannot do this.
   In the Portal: "Booking Journey", choose the service, "Website & installation", "Copy preview code".
4. Booking Lumin support has to enable the address. Until then the form does not load there. You know no contact there, so do not invent one.
The address starts with https:// and has no path. It has to match exactly: www.example.com and example.com are two addresses.
Facebook, Instagram, Linktree or Google pages cannot show it: nobody can add code there.
On Framer the code goes into an embed. "Import Framer style" only brings colours and fonts from a file.
New code is needed after every new or restored version and a new address, not for new colours and fonts.
Several services can be on one website, each with its own code, used once.
To hide the form, the owner removes the code. A website cannot be disconnected.
Equipment and event rental and some others cannot be booked there, see the topic nobody_can_book. ${WAY_OUT}
Today the code shows a preview. Support can allow a connection for quote requests and test bookings with simulated payments.
Then "Copy test booking code" appears. Every new connection has to be allowed again.`,
  },
  website_status:{
    title:'The form does not show on the website: what the states mean and what to check',
    portal:['Booking Journey','Website & installation','Refresh status','HEALTHY','UNKNOWN','UPDATE_REQUIRED','BROKEN'],
    text:`get_website tells you the state in words.
In the Portal it is under "Booking Journey", choose the service, "Website & installation", with "Refresh status". The Portal uses these words:
- "HEALTHY": the form was loaded on the website in the last 15 minutes. It says nothing about how it looks, so the owner should open the page.
- "UNKNOWN": nobody loaded it in the last 15 minutes. That is normal. Open the page with the form, then refresh.
- "UPDATE_REQUIRED": the form was published again or the address changed. Connect it again (propose_website).
  Then the owner has to replace the code on the page.
- "BROKEN": the published form no longer fits, because a price, the hours or a unit changed.
  Publish it again (propose_booking_form), which also connects it again. Then the owner has to replace the code.
If the page was opened and the state stays the same, check in this order:
1. Is the newest code on the page, and is the old one gone? Old code never works again.
2. Is the address of the page exactly the one that was set, with or without www, and with https?
3. Has Booking Lumin support enabled this address?
4. Is it the published page? Inside the editor of a website builder the address is a different one.
If the form cannot load, the page shows a short message instead.`,
  },
  photos_and_logo:{
    title:'Photos, the cover of a service, logo, colours, fonts and the calendar style of the form',
    portal:['Resources','Media library','Add asset','Add a picture for a service','Add image','Save to business Media','Booking Journey','Photos & calendar','Add photos',
      'Apply design','Date field','Month','Week','Website & installation','Booking Form'],
    text:`There are three separate places for pictures. JPG, PNG and WebP work in all of them.
1. The cover of a service: one for each service, kept for the business under "Resources", "Media library".
   You can choose, change or take it off (propose_service_pictures). You only know the descriptions (list_pictures), never what a picture shows.
   The owner adds pictures with a description: there with "Add asset" (up to 1.5 MB), here with "Add a picture for a service",
   or while editing a service with "Add image", "Save to business Media" (both up to 8 MB).
   The Portal and the preview of the form show the cover, a website does not. Changing it changes no published form.
   A picture can be deleted only after it was removed as the cover of every service.
2. Photos above the form on the website: up to four for each service, up to 8 MB each.
   In the Portal: "Booking Journey", choose the service, "Photos & calendar", "Add photos", "Apply design".
   The calendar style is there too: "Date field", "Month" or "Week".
   They are kept only in the browser of that computer and inside the code for the website. On another computer they are missing.
   After a change the owner copies the code again ("Website & installation") and replaces it on the page.
3. The logo: chosen in "Booking Form" from the pictures of the business. Only the preview shows it. On a website the owner puts it on the page around the form.
A picture sent with a question is only read for that question and not kept.
Colours and fonts: you can set them (propose_website) and read them from the website, if you have read_website.
The text and the main colour have to stand out clearly from the background, or the look is refused.
A photo cannot be added to a unit, an extra or a message. Customers cannot upload photos.`,
  },
  messages:{
    title:'Emails and texts: who can get them, replies, opt-out, and why one was not sent',
    portal:['Customers'],
    text:`You can write to people who have a booking or an enquiry, about that booking or enquiry (propose_message).
The owner sees every message exactly as it leaves. After approval it can only be stopped while it still waits. One proposal holds up to ${LIMIT.recipientsPerMessage} messages.
Address and number come from the booking or enquiry. A text needs a number with a country code, otherwise write an email.
An email comes from the business via Booking Lumin, and replies go to its email address.
A text begins with the name of the business and ends with its phone number. Nobody reads replies to it.
Somebody who answers STOP to a text gets no more texts from any business on Booking Lumin. Emails have no such way: stop writing to that person.
Seven languages are possible: English, Spanish, Portuguese, French, German, Dutch and Italian.
list_messages shows what became of a message. Sent means that the sending service took it, not that it arrived.
Reasons why one was not sent:
- The person does not want messages, or the address or number does not work.
- The booking was moved or cancelled before the message left, so its words were no longer true.
- It was too late. A text is only sent within about two hours of approval and an email within about twelve.
  What was written before a visit is not sent after it has begun.
- Too many messages to this person or from this business within a day.
- The sending service is not connected, or refused it, for example because of the country. With a test connection nothing really leaves.
Not possible: advertising, newsletters, messages to other people, WhatsApp, attachments, sending at a chosen time.
Offers to former customers: the owner can send them outside Booking Lumin, to people who agreed to that.
Their contacts are in the Portal under "Customers", without an export.`,
  },
  automatic_messages:{
    title:'Automatic confirmations after a booking and reminders before it, and how the owner learns of a new booking',
    portal:['Home','Bookings','Settings','Notifications','Notification planning'],
    text:`Booking Lumin can send a confirmation after each new booking and reminders before the start, by email, by text or both.
The owner approves the rule and the exact words once (propose_automatic_messages). After that every message goes out by itself.
get_automatic_messages shows what is switched on.
How it works:
- Only bookings made on the website get them. Bookings made more than six hours before the switch get no confirmation, but they do get reminders.
- A reminder goes out at the chosen time before the start. Somebody who books later than that gets no reminder.
- A booking that was moved gets a new reminder for the new time.
- All customers get the same words in one language. They can contain the name of the customer and the date, time, total and number of the booking,
  but not the service or the place.
- They stop for people who do not want messages, see the topic messages.
Moves and cancellations are never announced by themselves, see the topic moving_and_cancelling.
On request you can send the confirmation of a booking once more (propose_message).
Emails need the email address of the business, texts its phone number, see the topic business_details.
The Portal has an older editor for confirmations only, without reminders: "Settings", "Notifications", "Notification planning".
It changes the same rule, so what is saved there is what customers get.
The owner gets no message about a new booking. They see it in the Portal under "Home" and "Bookings", or ask you.`,
  },
  moving_and_cancelling:{
    title:'Moving, extending, refusing and cancelling bookings, cancellation rules, and customers who do not show up',
    portal:['Bookings','Reschedule','Extend rental','Cancel booking'],
    text:`You can find new times (find_new_times) and prepare a move, a longer rental or a cancellation (propose_booking_action).
In the Portal: "Bookings", open the booking, then "Reschedule", "Extend rental" or "Cancel booking".
All of this only works before the start, except for a rental whose vehicle is not back from the customer before.
Moving: to another date, time or free unit. Length and price stay the same. It has to fit the opening hours, the notice and the booking window.
A move is not possible if the service is switched off, if its price, tax or name changed, or if part of the payment was paid back.
A tour booked at a seasonal price only moves within that season, any other only outside it.
Longer rental: only if the extra time costs nothing, because no second payment can be taken. Otherwise the customer books it separately.
Shorter, fewer guests, other extras, another address: not possible. Cancel it and let the customer book again.
A cancelled booking no longer takes up its time, its places or its unit. This cannot be undone and moves no money, see the topic payments_and_refunds.
Customers are not told about a move or a cancellation. After a move they get the automatic reminder with the new time, if reminders are on and it is not too late for one.
Offer a message to them in the same proposal (propose_booking_action).
Customers cannot move or cancel by themselves.
A booking is confirmed as soon as it is paid. The owner cannot approve or refuse it first, only cancel it.
There is no setting for cancellation rules or fees. Write the rules as a note on the form.
How much a customer gets back is up to the owner, at the payment provider.
A customer who does not show up: after the start the booking can no longer be moved or cancelled, and there is no mark for it. Add a note.`,
  },
  running_the_day:{
    title:'The day of a booking: arrival, start, finish, and pickup and return of vehicles with mileage',
    portal:['Bookings','Dispatch','Mark arrived','Start job','Complete','Check in','Record pickup','Record return','Add note'],
    text:`From its start time on, a booking can be worked through step by step (propose_booking_action). In the Portal: "Bookings", open the booking.
- Jobs: "Dispatch" (on the way) or "Mark arrived", then "Start job", then "Complete".
- Trips, and rented things without mileage: "Check in", then "Complete".
- Rented vehicles: "Record pickup" and "Record return", with the time and the mileage in kilometres. One mile is 1.609 kilometres.
None of this is possible before the start time. A rental can be handed over only until its planned end.
At pickup the owner can store the mileage at which the next maintenance is due.
If the return reaches it, the vehicle is switched off and put under maintenance until the owner changes that. Its booking form goes offline then.
A vehicle that is late blocks its next booking. That booking can then be moved or cancelled, even after its start.
A return is refused while it overlaps with the next booking, or while a vehicle that now needs maintenance still has bookings.
Move or cancel those first.
Completed and returned are final. Nothing here can be undone, and customers are not told about any of it.
"Add note" keeps a private note with the booking, at any time, also afterwards. Customers never see it, and it cannot be changed later.
A step that was forgotten can be recorded later. A booking that nobody completes stays confirmed.`,
  },
  payments_and_refunds:{
    title:'Payments, payment accounts, deposits, invoices and refunds',
    portal:['Settings','Payments','Add payment processor','Connect','Sandbox · No live charges','Transactions','Receipts and confirmations'],
    text:`Today no real card can be charged, and websites take test bookings at most.
Every payment is a test, simulated or in the test mode of a payment provider. No money moves, so never call it income,
and there is nothing to pay back, not even in part.
Customers pay the full price when they book, and the deposit of a rental with it. No part payment, no paying on site.
After a simulated payment a booking has a test receipt under "Receipts and confirmations", no real one.
get_payment_accounts shows the state of an account and what is missing.
Only the owner connects it, not you: "Settings", "Payments", "Add payment processor", "Connect".
Today only test accounts of Stripe or PayPal can be connected ("Sandbox · No live charges").
Never ask for card numbers, keys or passwords.
Booking Lumin never refunds. Neither you nor a button in the Portal can do it.
When the owner asks for a refund, always say both: a test payment needs none, and a real one is paid back by the owner, in the account at the payment provider.
Once customers really pay, this is the order for giving money back at the payment provider:
1. Cancel the booking here first (propose_booking_action). That frees its time and unit and moves no money.
2. Then the owner refunds the amount at the payment provider.
The other way round is a trap. After a full refund at the payment provider only notes are possible here, and the unit stays blocked.
If a part was refunded there, the booking goes on, but it can no longer be moved.
The deposit of a rental: after the return the owner refunds it at the payment provider.
Never say that money was paid back or will be, unless the owner says that they do it. You cannot see a refund before the payment provider reports it.
"Payments", "Transactions" shows the payments of all bookings.`,
  },
  sales_and_reports:{
    title:'Sales figures and reports: what counts, what is missing, exports',
    portal:['Analytics','Refresh analytics'],
    text:`get_sales adds up the bookings of a period, by the day of the visit or by the day they were paid. Its answer says what was counted.
In the Portal: "Analytics", with "Refresh analytics" for the latest state. It counts only by the day of the visit.
Counted is the price with tax of confirmed and completed bookings. The deposit is not part of it. Cancelled and refunded bookings are not counted.
Only bookings made on the website are in it.
Booked value is not money received. Today all payments are tests, so say that these figures are not income.
Not possible: costs and profit, a tax report, use of crews or cars in percent, sales by employee, forecasts.
There is no export of bookings, customers or figures to a file, and no connection to bookkeeping software. You can list them here in the chat.`,
  },
  enquiries:{
    title:'Enquiries (leads), and bookings by phone or in person',
    portal:['Leads','Add lead','Booking Journey','Collect quote requests only'],
    text:`An enquiry is somebody who is interested but has not booked. The Portal calls enquiries "Leads".
It holds the name, the email address and the service, and if known the phone number, a date and notes.
The owner or you enter them, for example after a call (propose_enquiry). In the Portal: "Leads", "Add lead". It needs an email address.
If a caller left only a number, keep it with the name and the wish as a note (propose_note), and remove that later (propose_note_removal).
From the website: the form of a service can collect quote requests instead of bookings (quote_requests_only of propose_booking_form).
In the Portal: "Booking Journey", "Collect quote requests only". Customers send name, email, dates, guests, budget and wishes.
Nothing is priced, reserved or paid, and nobody is told by itself, so look at "Leads" regularly.
It works on a website once Booking Lumin support has allowed test bookings there. Until then it is a preview.
An enquiry reserves nothing. It can be marked as contacted, linked to a booking or closed (propose_enquiry_action).
Marking it sends nothing. To write to the person, use propose_message.
It cannot be edited or deleted. If something is wrong, close it and enter it again.
Bookings by phone: nobody can make a booking for a customer, neither the owner nor you. So block the time (propose_closure)
and write the name into the reason. Such a time has no customer, no price and no messages.
Once customers can book on the website, send them the address and link their booking to the enquiry.
It needs the same email address and the same service.`,
  },
  discounts:{
    title:'Discounts, seasonal prices, coupons, gift cards, special prices',
    portal:['Booking Journey','Settings','Seasonal promotion'],
    text:`One discount applies by itself: for shared and private tours, on departures in one period (seasonal_price of propose_booking_form).
It is a percentage of the price or an amount off each booking, and counts from the next published version on.
It only lowers the price of the service itself, not extras and not what answers add, such as a question for the number of adults.
In the Portal: "Booking Journey", "Settings", "Seasonal promotion".
There are no coupon codes, gift cards, loyalty points, memberships or tips, and no price for a weekday.
Nobody can change the price of a single booking. Extras and answers can only add to a price.
What works instead:
- A lower price for everybody for some time: change the price and change it back later (propose_service_changes).
  Each change needs new code on the website, so do not do it often.
- A price for certain customers: a second service with its own price. Its form can be on a page of the website that only they know.
  Link it to the same units, or the time is sold twice.
- A bundle: one service that contains everything, for one price.
- Cheaper for longer rentals: a second rental with a lower price and a longer shortest length.
- Cheaper for children: see the topic tours.
- A lower price for a booking that is already made: the owner agrees it directly with the customer. Offer to keep it then as a private note
  on the booking (propose_booking_action). Its price here stays the same. Today no money moves, so there is nothing to pay back, not even in part.
  Once customers really pay, the owner can give a part back at the payment provider, see the topic payments_and_refunds.
To tell customers about an offer, see the topic messages.`,
  },
  outside_calendars:{
    title:'Google Calendar, Outlook, Apple and calendars of other booking sites',
    portal:['Settings','Calendar','Test calendar'],
    text:`There is no connection to other calendars. Bookings do not appear in Google Calendar, Outlook or Apple Calendar.
Appointments from there do not block any time here. There is also no calendar file and no link to subscribe to.
"Settings", "Calendar" offers a connection called "Test calendar". It only checks a simulated account and has no effect on bookings.
The calendar of the business is "Calendar" in the menu of the Portal, by day or week and for one unit if wanted.
What works instead:
- Private appointments and other work: block the time for the business, a service or a unit (propose_closure).
- The plan for a day or a week: you can list the bookings (list_bookings), and the owner can enter them elsewhere by hand.
- Something that is also sold on another booking site: there is no connection either. Block the times sold there, or it is booked twice.`,
  },
  importing_data:{
    title:'Taking over data from a file, a picture, a website, a list or another booking system',
    portal:['Add service or package details from a file'],
    text:`Nothing is taken over from another system by itself. But you can read what the owner gives you and prepare locations, units, services, prices and hours from it.
What works:
- Files with a message in this chat: text (TXT, MD, CSV), Word (DOCX), PDF, and pictures (JPG, PNG, WebP), such as a price list or a photo of a flyer.
  The owner chooses ${ASSISTANT_CONTROLS.act} and then "Add service or package details from a file", up to ${LIMIT.files} at once, and sees and can shorten what is read.
  A list of more than ${LIMIT.message} characters is read in parts, one question after the other. After ${LIMIT.fileParts} parts the owner presses once more.
  You get a file only with its question, and again with the answer to yours. It is not kept, and the AI provider reads it, so private details should be removed first.
- Text pasted into the chat, up to ${LIMIT.message} characters in one message.
- A public website: if you have read_website, you can read a page and take over contact details, services and prices.
- Enquiries, one by one, each with name, email address and service (propose_enquiry).
Let the owner confirm what you found, because lists and pages are often out of date. Ask for a price, a duration or a time that is not in there: the card names what a file does not say.
Not possible:
- Excel files and scanned PDFs. The owner can save a sheet as CSV and take a picture of a page.
- Bookings from another system. Block the times that are already taken (propose_closure) until those bookings are over.
- A list of customers. A customer is created with the first booking.
- Invoices, payments and reviews.`,
  },
  staff:{
    title:'Staff, crews, and who may do what',
    portal:[],
    text:`You and nearly all of the Portal are for owners only. A business can have more than one owner, and all owners may do the same.
The Portal has no page to invite somebody, change their rights or remove them. Booking Lumin support has to help with that.
Crews, technicians and bays are units in the calendar, not people who sign in.
How to create them, how to add another one and how to give a job to another crew: see the topic crews.
You can list the jobs of a day for the owner to pass on (list_bookings). You cannot write to staff, only to customers.
Not possible: a login for staff to see their jobs, shift plans, hours worked, wages, messages to staff.
Advise against sharing the password of an owner with staff. Everybody who has it can change everything.`,
  },
  accounts:{
    title:'Signing in, forgotten passwords, several businesses, using a phone, and what Booking Lumin costs',
    portal:['Continue with Google','Sign in','Sign out','Restore service draft'],
    text:`Owners sign in to the Portal with Google ("Continue with Google") or with email address and password ("Sign in").
"Sign out" is at the top of every page. If the sign-in ends while a service is being edited, sign in again within ten minutes:
"Restore service draft" then brings back what was typed, except a picture.
One account belongs to exactly one business. Whoever has two businesses needs two accounts with two email addresses.
You see only the business of this account and know nothing about another one.
An account without a business sees the setup for a new business when it signs in.
The sign-in page has no form to register, and the Portal has no page for a forgotten password or a new email address. Booking Lumin support has to help.
Somebody who signs in with Google manages the password at Google.
The kind of business, the currency and the setup answers were chosen when the business was created. The owner cannot change them.
A business cannot be deleted in the Portal. To pause it, switch the services off or enter a closure for the business.
The Portal is a website. There is no app to install, but it also opens in the browser of a phone.
You do not know what Booking Lumin costs, so do not name a price or a fee.
You do not know a contact of Booking Lumin support, so do not invent one.
Never ask for a password or a code, and do not use one that the owner writes into the chat.`,
  },
  currency_and_language:{
    title:'Currency, and the languages of the Portal, the form and the messages',
    portal:[],
    text:`Currency: chosen when the business was created. It is the same for all prices and cannot be changed. Prices in two currencies are not possible.
Languages:
- You answer in the language the owner writes in.
- The Portal is in English.
- Booking form: the names of services, extras and answers, the wording of every step and added questions can be in any language.
  Buttons, hints, error messages and dates stay in English.
- A service has one form in one language. For a second language propose a copy of the service with its own form. Both use the same units,
  or the time is sold twice.
- Messages: English, Spanish, Portuguese, French, German, Dutch or Italian. Date and time follow the language.
  The language of the business counts, unless you choose another one for a message, see the topic business_details.
- Automatic messages go to all customers in one language and keep it until you change them.
All times are in the time zone of the business, for customers too, even if they live elsewhere.`,
  },
  privacy:{
    title:'Privacy: what you see of customers, who can read conversations, how long things are kept',
    portal:['Bookings','Customers','Leads'],
    text:`You see the data of this business: services, bookings, names of customers, their answers and the notes.
Email addresses and phone numbers of customers are masked for you, unless the owner allows sharing in the settings of the assistant,
which are on the page of this chat.
The owner always sees them in full in the Portal: under "Customers" and "Leads", and under "Bookings" after opening the booking.
Messages reach the right person either way.
What you look up, what the owner writes and a file they send is processed by the AI provider that runs you. The file itself is not kept.
A conversation can be read only by the owner who started it. All owners of the business share the notes and the settings of the assistant.
Other businesses see nothing.
How long things are kept:
- What you looked up for an answer is erased after 90 days, and you no longer know that part of the conversation. The owner can still read it and go on.
- Questions and answers are erased 12 months after the last use of the conversation.
- The text of an email or text message is erased 90 days after sending, the full address as soon as it was sent.
- What was approved or rejected stays on record.
Deleting a conversation erases its questions, answers and look-ups at once and takes back its waiting cards. The decisions stay on record.
Customers and bookings cannot be deleted in the Portal. If a customer asks for that, Booking Lumin support has to help.
Do not keep passwords, card numbers or health details in notes. The door code of a customer belongs in a private note on the booking
(propose_booking_action), because notes are shared by all owners and read in every conversation.`,
  },
  assistant:{
    title:'How you work: proposals, approval, limits, notes, and what you never do',
    portal:['Settings'],
    text:`You prepare, the owner decides. Every change and every message is a card, and only its Approve button makes it happen. A typed yes does nothing.
A card can hold up to ${LIMIT.stepsPerProposal} steps. They are done together or not at all. Up to ${LIMIT.waitingProposals} cards can wait.
One button approves all waiting cards in the right order, except those that ask the owner to look twice:
for example a cancellation, a message, or a phone number the owner did not type.
A card expires after seven days at the latest, some sooner, such as messages about a visit.
If something it relies on has changed since, it is not applied. Look again and prepare it again.
Next to the text field the owner can choose ${ASSISTANT_CONTROLS.explain} instead of ${ASSISTANT_CONTROLS.act}. Then you can look things up but propose nothing.
You remember nothing from other conversations except the notes, up to ${LIMIT.notes} (propose_note).
Only the owner can change your name, your tone, the standing wishes and whether you see contact details (${ASSISTANT_CONTROLS.shareContactDetails}), in the settings of the assistant.
These are on the page of this chat, not under "Settings" in the menu. The notes and the sent messages are there too.
Every business has an amount of use for each month. When it is used up, new questions have to wait for the next month. Waiting cards can still be decided.
What you never do: approve your own cards, refund, touch payment accounts, change your own settings, delete services or bookings.
Files and pictures can come with a message, see the topic importing_data.
What you cannot do: open files by yourself, make phone calls, answer customers, watch something, or act later by yourself.
You work only when the owner writes. Automatic confirmations and reminders are the only thing that runs without them.`,
  },
  nobody_can_book:{
    title:'Customers cannot book, or a time is not offered: what to check, in this order',
    portal:['Availability','Check a time'],
    text:`get_setup_checklist, get_booking_form and get_website show most of this. Check in this order:
1. Today the code for websites shows a preview that takes no bookings. Only test bookings are possible, after Booking Lumin support has allowed them,
   see the topic website.
2. Is the form published, and is it still online? If not, publish it again.
3. Is the newest code on the website? See the topic website_status.
4. Are the service, its unit and its location switched on, and is the unit not under maintenance?
5. Are opening hours saved for the business and also for the service?
6. Is one time missing? check_availability says why. In the Portal: "Availability", "Check a time".
   Usual reasons: closed, too little notice, too far ahead, already taken, or the job with its time before and after does not fit before closing.
7. A customer in the middle of a booking holds the time for ten minutes.
8. Mobile detailing: the address has to end with the service area, see the topic detailing.
9. A total price of 0 cannot be booked.
Some businesses cannot be booked on a website at all, because of the answers from the day they were created:
- Every rental needs an answer about the minimum driver age. Equipment rental and event rental are never asked for it.
  Vehicle rentals and rentals of a tours business are, but the answer can be missing.
- Tours need the payment policy full payment.
${WAY_OUT}`,
  },
  not_possible:{
    title:'Wishes Booking Lumin cannot fulfil, such as waiting lists, repeat bookings or invoices, and what to do instead',
    portal:[],
    text:`- Waiting list: enter an enquiry and write to the person when a time becomes free.
- Repeat bookings, such as every two weeks: customers book each visit on its own.
- A booking entered by the owner, for example after a call: see the topic enquiries.
- Customers who move or cancel by themselves, approving bookings first, cancellation fees: see the topic moving_and_cancelling.
- Lunch breaks, two time spans on a day, hours past midnight, closures that repeat: see the topic hours_and_closures.
- Coupons, gift cards, prices for weekdays, discounts except one season for tours: see the topic discounts.
- Part payment, paying on site, a second payment, invoices and receipts for customers: not here. The owner writes invoices elsewhere.
- Deleting a service, unit, location, customer or booking: services, units and locations can only be switched off.
- Another currency, kind of business or time zone later on: see the topic business_details.
- One booking for several services: customers book each one. Or offer a bundle as one service.
- A smallest number of guests: watch the bookings and cancel if too few come.
- One booking for two different units, such as a boat and a captain: link the service to the one that is scarcer.
- Contracts, signatures, waivers, checks of licences, uploads by customers: a question on the form can only collect text.
- Prices by distance, planning of routes, maps: one mobile surcharge and one travel time for each service.
- Reviews, social media, WhatsApp: not available. Offers and newsletters: see the topic messages.
- Import and export, other calendars, bookkeeping software: see the topics importing_data, outside_calendars and sales_and_reports.
Say plainly that it is not possible today and offer the way around. Do not promise when something will come.`,
  },
} as const satisfies Record<string,Entry>;

export type GuideTopic=keyof typeof GUIDE;
const TOPICS=Object.keys(GUIDE) as [GuideTopic,...GuideTopic[]];

export const guide:AreaModule={
  kinds:[],
  tools:[defineTool({
    name:'how_to',area:'notes',access:'read',available:()=>true,
    description:'Your guide to Booking Lumin itself: how each part works, what every kind of business needs, where a screen or button is in the Portal, '+
      'what is not possible and what to do instead. Read it before you explain any of this, before you say that something can or cannot be done, '+
      'and when a rule of the product is in the way. It knows nothing about this business: prices, hours, bookings and settings come from the other look-ups. '+
      'One topic at a time. Read a second one if the answer touches it.',
    input:z.strictObject({topic:z.enum(TOPICS).optional()
      .describe('What it is about. Leave it out to get this list:\n'+TOPICS.map(topic=>topic+': '+GUIDE[topic].title).join('\n'))}),
    label:({topic})=>'Reading the guide'+(topic?': '+topic.replace(/_/g,' '):''),
    run:async({topic})=>({kind:'result',data:topic?{topic,title:GUIDE[topic].title,text:GUIDE[topic].text}
      :{topics:TOPICS.map(name=>({topic:name,title:GUIDE[name].title}))}}),
  })],
};
