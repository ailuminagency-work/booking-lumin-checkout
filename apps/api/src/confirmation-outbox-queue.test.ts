import {describe, expect, it, vi} from 'vitest';
import type {Pool} from 'pg';
import {createConfirmationOutboxQueue} from './confirmation-outbox-queue';

const tenant = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const booking = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const key = tenant + ':' + booking + ':booking.confirmed:email';

function connection(rows: unknown[], options: {failStatement?:boolean; failRollback?:boolean} = {}) {
  const release=vi.fn();
  const query=vi.fn(async (sql: string) => {
    if (sql === 'rollback' && options.failRollback) throw Error('synthetic rollback failure');
    if (sql.includes('outbox_confirmation_delivered')) {
      if (options.failStatement) throw Error('synthetic connection interruption');
      return {rows};
    }
    return {rows:[]};
  });
  return {release,query};
}
describe('confirmation delivery evidence and connection recovery', () => {
  it.each([[true], [false]])('returns the explicit persisted delivery flag %s', async recorded => {
    const client=connection([{result:recorded}]);
    const queue=createConfirmationOutboxQueue({connect:async()=>client} as unknown as Pool, tenant);
    await expect(queue.isDelivered(key)).resolves.toBe(recorded);
    expect(client.release).toHaveBeenCalledOnce();
  });
  it.each([
    {name:'missing row',rows:[]}, {name:'unknown value',rows:[{result:null}]},
    {name:'unexpected type',rows:[{result:'false'}]}, {name:'duplicate rows',rows:[{result:false},{result:false}]},
  ])('rejects a $name instead of treating it as permission to send',async ({rows})=>{
    const client=connection(rows);
    const queue=createConfirmationOutboxQueue({connect:async()=>client} as unknown as Pool,tenant);
    await expect(queue.isDelivered(key)).rejects.toThrow('CONFIRMATION_QUEUE_UNAVAILABLE');
  });
  it('discards a connection when rollback fails and leaves a later verified read usable',async()=>{
    const interrupted=connection([],{failStatement:true,failRollback:true});
    const healthy=connection([{result:true}]);
    const connect=vi.fn().mockResolvedValueOnce(interrupted).mockResolvedValueOnce(healthy);
    const queue=createConfirmationOutboxQueue({connect} as unknown as Pool,tenant);
    await expect(queue.isDelivered(key)).rejects.toThrow('CONFIRMATION_QUEUE_UNAVAILABLE');
    expect(interrupted.release).toHaveBeenCalledWith(true);
    expect(connect).toHaveBeenCalledTimes(1);
    await expect(queue.isDelivered(key)).resolves.toBe(true);
    expect(healthy.release).toHaveBeenCalledOnce();
  });
});
