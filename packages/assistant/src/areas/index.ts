import type {AreaModule} from '../kinds';
import {bookings} from './bookings';
import {business} from './business';
import {catalog} from './catalog';
import {forms} from './forms';
import {general} from './general';
import {guide} from './guide';
import {look} from './look';
import {media} from './media';
import {messages} from './messages';
import {notes} from './notes';
import {payments} from './payments';
import {schedule} from './schedule';

/**
 * Everything the assistant can do. The order is the order in which the model
 * reads the tools, and it is part of what the provider keeps in its cache, so
 * new ones go to the end of their own area.
 */
export const AREAS:readonly AreaModule[]=[business,catalog,schedule,forms,bookings,messages,notes,guide,general,media,look,payments];
