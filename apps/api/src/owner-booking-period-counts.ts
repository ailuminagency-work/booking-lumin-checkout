import {OwnerBookingPeriodCounts} from '@lumin/contracts';
import type {Pool, PoolClient} from 'pg';
import {Uuid} from './contracts';
import {FlowError} from './repository';

export type OwnerBookingPeriodCountsReader = (actor: string, tenant: string) => Promise<OwnerBookingPeriodCounts>;

// Use the business calendar and scheduled start. Each range is half open.
// Coarsely bound the UTC index scan, then test exact local wall times. Simply
// converting local boundaries to UTC loses one occurrence at repeated midnight.
const bookingPeriodCountsSql = `
 with business_clock as (
   select t.id, t.timezone, (coalesce($2::timestamptz, transaction_timestamp()) at time zone t.timezone)::date as date
   from public.tenants t
   where t.id = $1 and t.timezone ~ '^(UTC|[A-Za-z_]+(/[A-Za-z0-9_+-]+)+)$'
 ), periods as materialized (
   select id, timezone, date,
     date::timestamp as day_start,
     (date + 1)::timestamp as day_end,
     date_trunc('week', date::timestamp) as week_start,
     date_trunc('week', date::timestamp) + interval '1 week' as week_end,
     date_trunc('month', date::timestamp) as month_start,
     date_trunc('month', date::timestamp) + interval '1 month' as month_end
   from business_clock
 )
 select jsonb_build_object(
   'tenantId', p.id, 'timezone', p.timezone, 'localDate', to_char(p.date, 'YYYY-MM-DD'),
   'today', jsonb_build_object(
     'confirmed', count(*) filter (where b.state = 'confirmed' and b.local_start >= p.day_start and b.local_start < p.day_end),
     'completed', count(*) filter (where b.state = 'completed' and b.local_start >= p.day_start and b.local_start < p.day_end),
     'cancelled', count(*) filter (where b.state = 'cancelled' and b.local_start >= p.day_start and b.local_start < p.day_end)),
   'week', jsonb_build_object(
     'confirmed', count(*) filter (where b.state = 'confirmed' and b.local_start >= p.week_start and b.local_start < p.week_end),
     'completed', count(*) filter (where b.state = 'completed' and b.local_start >= p.week_start and b.local_start < p.week_end),
     'cancelled', count(*) filter (where b.state = 'cancelled' and b.local_start >= p.week_start and b.local_start < p.week_end)),
   'month', jsonb_build_object(
     'confirmed', count(*) filter (where b.state = 'confirmed' and b.local_start >= p.month_start and b.local_start < p.month_end),
     'completed', count(*) filter (where b.state = 'completed' and b.local_start >= p.month_start and b.local_start < p.month_end),
     'cancelled', count(*) filter (where b.state = 'cancelled' and b.local_start >= p.month_start and b.local_start < p.month_end))
 ) result
 from periods p
 left join lateral (
   select booking.state, booking.slot_start at time zone p.timezone as local_start
   from public.bookings booking
   where booking.tenant_id = p.id
     and booking.slot_start >= (least(p.week_start, p.month_start) at time zone 'UTC') - interval '48 hours'
     and booking.slot_start < (greatest(p.week_end, p.month_end) at time zone 'UTC') + interval '48 hours'
     and booking.state in ('confirmed','completed','cancelled')
 ) b on true
 group by p.id, p.timezone, p.date
`;

export function createOwnerBookingPeriodCountsReader(pool: Pool, testClock?: () => Date): OwnerBookingPeriodCountsReader {
  return async (actor, tenant) => {
    if (!Uuid.safeParse(actor).success || !Uuid.safeParse(tenant).success) throw new FlowError('INVALID_REQUEST');
    const tenantId = tenant.toLowerCase();
    let client: PoolClient | undefined;
    let broken = false;
    try {
      client = await pool.connect();
      await client.query('begin isolation level repeatable read');
      await client.query("set local statement_timeout='5s'");
      await client.query("set local lock_timeout='3s'");
      await client.query('set local role service_role');
      await client.query('select lumin.flow_actor($1::uuid,$2::uuid,false)', [actor.toLowerCase(), tenantId]);
      const result = await client.query(bookingPeriodCountsSql, [tenantId, testClock?.().toISOString() ?? null]);
      const counts = OwnerBookingPeriodCounts.safeParse(result.rows[0]?.result);
      if (result.rows.length !== 1 || !counts.success || counts.data.tenantId !== tenantId) throw new FlowError('INTERNAL_ERROR');
      await client.query('commit');
      return counts.data;
    } catch (error) {
      try {
        await client?.query('rollback');
      } catch {
        broken = true;
      }
      if (error instanceof FlowError) throw error;
      const code = (error as {code?: string})?.code;
      throw new FlowError(code === '42501' ? 'FORBIDDEN' : 'INTERNAL_ERROR');
    } finally {
      client?.release(broken);
    }
  };
}
