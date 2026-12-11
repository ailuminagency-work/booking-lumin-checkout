import type {Pool,PoolClient} from 'pg';
import {OwnerBookingScheduleActivity} from '@lumin/contracts';
import {Uuid} from './contracts';
import {FlowError} from './repository';

export type OwnerBookingScheduleActivityReader = (actor:string,tenant:string,booking:string) => Promise<OwnerBookingScheduleActivity>;

export function createOwnerBookingScheduleActivityReader(pool:Pool):OwnerBookingScheduleActivityReader {
  return async (actor,tenant,booking) => {
    if(![actor,tenant,booking].every(id=>Uuid.safeParse(id).success))throw new FlowError('INVALID_REQUEST');
    const scopedTenant = tenant.toLowerCase(), scopedBooking = booking.toLowerCase();
    let client:PoolClient|undefined;
    let broken = false;
    try {
      client = await pool.connect();
      await client.query('begin isolation level repeatable read');
      await client.query("set local statement_timeout='5s'");
      await client.query("set local lock_timeout='3s'");
      await client.query('set local role service_role');
      const rows = (await client.query(
        'select lumin.owner_booking_schedule_activity($1::uuid,$2::uuid,$3::uuid) as result',
        [actor.toLowerCase(), scopedTenant, scopedBooking],
      )).rows;
      const result = OwnerBookingScheduleActivity.safeParse(rows[0]?.result);
      if(rows.length!==1||!result.success||result.data.tenantId!==scopedTenant||result.data.bookingId!==scopedBooking) {
        throw new FlowError('INTERNAL_ERROR');
      }
      await client.query('commit');
      return result.data;
    } catch(error) {
      try { await client?.query('rollback'); } catch { broken = true; }
      if(error instanceof FlowError)throw error;
      const code = (error as {code?:unknown})?.code;
      throw new FlowError(code==='42501'?'FORBIDDEN':code==='P0002'?'NOT_AVAILABLE':
        code==='42883'||code==='42P01'?'UNSUPPORTED_CONFIG':'INTERNAL_ERROR');
    } finally {
      client?.release(broken);
    }
  };
}
