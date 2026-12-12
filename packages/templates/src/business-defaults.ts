import {BusinessProfile,type BusinessType,type ServiceArchetype} from "@lumin/contracts";
import {getTemplate} from "./registry";

export interface BusinessTemplateDefaults {
 readonly templateVersion:1;
 readonly businessType:BusinessType;
 /** A structural profile need not have a pre-priced service in the demo registry. */
 readonly serviceTemplateKey:string|null;
 readonly archetype:ServiceArchetype;
 readonly primaryNavigation:readonly {readonly id:"home"|"bookings"|"booking-form"|"services-pricing"|"settings";readonly label:string}[];
 readonly context:{readonly bookingLabel:string;readonly resourceLabel:string};
 readonly catalog:{readonly singular:string;readonly plural:string;readonly optionsLabel:string};
 readonly booking:{readonly steps:readonly {readonly id:"service"|"options"|"schedule"|"customer"|"review";readonly label:string;readonly fieldIds:readonly string[]}[]};
 /** Descriptive resource defaults only. Capacity and allocation require owner configuration. */
 readonly resourceModel:{readonly kind:"crew"|"technician"|"vehicle"|"equipment"|"departure";readonly mode:"pooled"|"exclusive"|"owner_configured"};
}
interface Preset {
 readonly bookingLabel:string;
 readonly resourceLabel:string;
 readonly singular:string;
 readonly plural:string;
 readonly optionsLabel:string;
 readonly fields:readonly string[];
 readonly resource:BusinessTemplateDefaults["resourceModel"];
}
type TemplateBinding={readonly key:string}|{readonly key:null;readonly archetype:ServiceArchetype};
const presets:Readonly<Record<BusinessType,Preset & TemplateBinding>>={
 HOUSEKEEPING:{key:"housekeeping",bookingLabel:"Jobs",resourceLabel:"Cleaners",singular:"Service",plural:"Services",optionsLabel:"Cleaning options",fields:["answers.bedrooms","answers.bathrooms","answers.depth","answers.frequency","addonIds"],resource:{kind:"crew",mode:"pooled"}},
 AUTO_DETAILING:{key:"car-detailing",bookingLabel:"Appointments",resourceLabel:"Technicians",singular:"Detailing service",plural:"Detailing services",optionsLabel:"Detailing options",fields:["answers.package","answers.vehicle","addonIds"],resource:{kind:"technician",mode:"pooled"}},
 VEHICLE_RENTAL:{key:"vehicle-rental",bookingLabel:"Reservations",resourceLabel:"Fleet",singular:"Vehicle",plural:"Vehicles",optionsLabel:"Rental period",fields:["rentalPeriods"],resource:{kind:"vehicle",mode:"exclusive"}},
 EQUIPMENT_RENTAL:{key:"equipment-rental",bookingLabel:"Reservations",resourceLabel:"Equipment",singular:"Equipment item",plural:"Equipment",optionsLabel:"Rental period",fields:["rentalPeriods"],resource:{kind:"equipment",mode:"exclusive"}},
 EVENT_RENTAL:{key:"tent-event-rental",bookingLabel:"Reservations",resourceLabel:"Inventory",singular:"Event item",plural:"Event items",optionsLabel:"Event items and extras",fields:["itemQuantities","addonIds"],resource:{kind:"equipment",mode:"pooled"}},
 JUNK_REMOVAL:{key:"junk-removal",bookingLabel:"Pickups",resourceLabel:"Crews",singular:"Removal item",plural:"Removal items",optionsLabel:"Items and pickup extras",fields:["itemQuantities","addonIds"],resource:{kind:"crew",mode:"pooled"}},
 // Shared and private departures have different inventory semantics. The owner
 // must choose them during setup. A type alone supplies no guest limits or rate.
 TOURS_EXPERIENCES:{key:null,archetype:"configurable",bookingLabel:"Reservations",resourceLabel:"Departures",singular:"Experience",plural:"Experiences",optionsLabel:"Guest options",fields:[],resource:{kind:"departure",mode:"owner_configured"}},
};
function freeze<T>(value:T):T{if(value&&typeof value==="object"){for(const child of Object.values(value))freeze(child);Object.freeze(value);}return value;}
/**
 * Resolve structural defaults from the authenticated business-profile receipt.
 * Parsing proves shape, not authentication: callers obtain the profile from the
 * owner API. A theme, service archetype, or label cannot substitute for it.
 * This resolver neither materializes the legacy priced service templates nor
 * persists/applies a template. Shared engines continue consuming Service data.
 */
export function getBusinessTemplateDefaults(profile:unknown):BusinessTemplateDefaults {
 const authoritative=BusinessProfile.parse(profile),p=presets[authoritative.businessType];
 return freeze({templateVersion:authoritative.templateVersion,businessType:authoritative.businessType,serviceTemplateKey:p.key,archetype:p.key===null?p.archetype:getTemplate(p.key).archetype,
  primaryNavigation:[{id:"home",label:"Home"},{id:"bookings",label:"Bookings"},{id:"booking-form",label:"Booking Form"},{id:"services-pricing",label:"Services & Pricing"},{id:"settings",label:"Settings"}],
  context:{bookingLabel:p.bookingLabel,resourceLabel:p.resourceLabel},
  catalog:{singular:p.singular,plural:p.plural,optionsLabel:p.optionsLabel},
  booking:{steps:[{id:"service",label:p.singular,fieldIds:["serviceId"]},{id:"options",label:p.optionsLabel,fieldIds:[...p.fields]},{id:"schedule",label:"Date and time",fieldIds:["requestedStart"]},{id:"customer",label:"Contact details",fieldIds:["customer.name","customer.email"]},{id:"review",label:"Review",fieldIds:[]}]},
  resourceModel:{...p.resource}});
}
