import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {Pool} from 'pg';
import {createConfirmationOutboxQueue} from './confirmation-outbox-queue';

// Start inside the same fresh and explicitly checked database used by run-integration.sh.
// No delivery provider is mounted. This exercise only reads the empty receipt ledger.
assert.equal(process.env.LOCAL_HARNESS,'1');
assert.equal(process.env.FLOW_TEST_DISPOSABLE,'1');
assert.equal(process.env.PGHOST,'127.0.0.1');
assert.equal(process.env.PGUSER,'postgres');
assert.match(process.env.PGPORT ?? '',/^[1-9][0-9]{3,4}$/);
assert.match(process.env.PGDATABASE ?? '',/^lumin_notify_receipt_[a-z0-9_]{1,25}$/);
for(const key of ['DATABASE_URL','PGHOSTADDR','PGSERVICE','PGSERVICEFILE','PGPASSFILE','PGOPTIONS']) assert.equal(process.env[key],undefined);
const ci=process.env.GITHUB_ACTIONS==='true';
const expectedHost=ci ? process.env.HOUSEKEEPING_FIXTURE_CI_DATABASE_HOST : '127.0.0.1';
if(ci) {
  assert.equal(process.env.CI,'true');
  assert.equal(process.env.PGPORT,'5432');
  assert.match(expectedHost ?? '',/^(?:10\.|172\.(1[6-9]|2[0-9]|3[01])\.|192\.168\.)/);
}
const pool=new Pool({max:1,connectionTimeoutMillis:3000,statement_timeout:5000});
const tenant=randomUUID();
const key=tenant+':'+randomUUID()+':booking.confirmed:email';
try {
  const initial=(await pool.query('select pg_backend_pid() pid, host(inet_server_addr()) host, inet_server_port() port, current_database() db, current_user as actor')).rows[0];
  assert.equal(initial.host,expectedHost);
  assert.equal(String(initial.port),process.env.PGPORT);
  assert.equal(initial.db,process.env.PGDATABASE);
  assert.equal(initial.actor,'postgres');
  let rollbackAttempted=false;
  let transactionFailed=false;
  const interrupted={
    async connect() {
      const client=await pool.connect();
      return {
        async query(sql:string,values?:unknown[]) {
          if(sql==='rollback') {
            assert.ok(transactionFailed);
            rollbackAttempted=true;
            throw Error('Simulated transport loss before rollback reached PostgreSQL');
          }
          if(sql.includes('outbox_confirmation_delivered')) {
            transactionFailed=true;
            // Provoke a real SQL error in the transaction, without changing data.
            return client.query('select 1/0');
          }
          return client.query(sql,values);
        },
        release:(discard?:boolean)=>client.release(discard),
      };
    },
  };
  await assert.rejects(createConfirmationOutboxQueue(interrupted as unknown as Pool,tenant).isDelivered(key),/CONFIRMATION_QUEUE_UNAVAILABLE/);
  assert.ok(rollbackAttempted);
  const recovered=(await pool.query('select pg_backend_pid() pid,current_user as actor')).rows[0];
  assert.notEqual(recovered.pid,initial.pid);
  assert.equal(recovered.actor,'postgres');
  assert.equal(await createConfirmationOutboxQueue(pool,tenant).isDelivered(key),false);
  console.log('PASS notification receipt recovery used a new connection and verified the persisted delivery flag');
} finally {
  await pool.end();
}
