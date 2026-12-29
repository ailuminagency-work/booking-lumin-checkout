import type {Pool} from 'pg';
import type {OwnerCapabilities} from '@lumin/contracts/src/production-owner.mjs';
import {createBookingAppearanceApi} from './booking-appearance';
import {paymentConnectionVisibilityEnabled} from './capability-flags';
import {createNotificationPlannerConfigApi} from './notification-planner-config';
import {createOperatingSettingsApi} from './operating-settings';
import {createOwnerCalendarApi} from './owner-calendar';
import {createOwnerInventoryApi} from './owner-inventory';
import {createOwnerJourneyApi} from './owner-journey';
import {createOwnerMediaApi} from './owner-media';
import {createOwnerOperationsApi} from './owner-operations';
import {createOwnerPaymentConnectionsReader} from './owner-payment-connections';
import {createWebsiteApi} from './website-adaptation';

/** The one host that serves published booking forms today. */
export const CHECKOUT_ORIGIN='https://booking-lumin-checkout-staging-staging.up.railway.app';

/**
 * The owner areas this deployment has switched on, working on the given
 * connections. The Portal's routes and the assistant are built from this one
 * list, so the assistant can never do more than the Portal can.
 */
export function ownerAreas(env:Readonly<Record<string,string|undefined>>,db:Pool,options:{customerOrigins:readonly string[];testBookingSiteIds:readonly string[];production?:OwnerCapabilities;
  /** Where the bytes of pictures are kept, if not in the database. Choosing a picture does not need them. */
  mediaStorage?:Parameters<typeof createOwnerMediaApi>[1]}){
  const on=(flag:string)=>env.BOOKING_LUMIN_ENV==='staging'&&env['BOOKING_LUMIN_'+flag]==='1';
  const production=env.BOOKING_LUMIN_ENV==='production'?options.production:undefined;
  const inventory=production?.inventory??on('OWNER_INVENTORY');
  const calendar=inventory&&(production?.calendar??on('OWNER_CALENDAR'));
  const journey=calendar&&on('OWNER_JOURNEY')&&options.customerOrigins.includes(CHECKOUT_ORIGIN);
  return {
    ...((production?.settings??on('OPERATING_SETTINGS'))?{settings:createOperatingSettingsApi(db)}:{}),
    ...(inventory?{inventory:createOwnerInventoryApi(db)}:{}),
    ...(calendar?{calendar:createOwnerCalendarApi(db)}:{}),
    ...(calendar&&(production?.operations??on('OWNER_OPERATIONS'))?{operations:createOwnerOperationsApi(db)}:{}),
    // The Portal asks the database for the look itself. The assistant has no session of its own there.
    ...(journey?{journey:createOwnerJourneyApi(db,CHECKOUT_ORIGIN),appearance:createBookingAppearanceApi(db)}:{}),
    ...(journey&&on('WEBSITE_ADAPTATION')?{website:createWebsiteApi(db,CHECKOUT_ORIGIN,{testBookingSiteIds:[...options.testBookingSiteIds]})}:{}),
    ...((production?.media??on('OWNER_MEDIA'))?{media:createOwnerMediaApi(db,options.mediaStorage)}:{}),
    ...(on('NOTIFICATION_AUTHORING')?{notifications:createNotificationPlannerConfigApi(db)}:{}),
    ...(paymentConnectionVisibilityEnabled(env)?{payments:{read:createOwnerPaymentConnectionsReader(db)}}:{}),
  };
}
export type OwnerAreas=ReturnType<typeof ownerAreas>;
