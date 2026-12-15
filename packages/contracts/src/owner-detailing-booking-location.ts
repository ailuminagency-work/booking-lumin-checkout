import {z} from 'zod';
import {DetailingFulfillmentReservationInput} from './detailing-reservation';

const Service = z.string().guid().refine(value => value === value.toLowerCase());
const Address = DetailingFulfillmentReservationInput.shape.address.unwrap();

export const OwnerDetailingBookingLocation = z.discriminatedUnion('mode', [
  z.object({mode: z.literal('mobile'), serviceId: Service, address: Address}).strict(),
  z.object({mode: z.literal('shop'), serviceId: Service, address: z.null()}).strict(),
  z.object({mode: z.literal('unverified')}).strict(),
]);
export type OwnerDetailingBookingLocation = z.infer<typeof OwnerDetailingBookingLocation>;