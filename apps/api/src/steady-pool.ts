import type {Pool} from 'pg';

/**
 * A connection can break at any time, because the database restarts or the network fails. What was asked over it then
 * fails, and whoever asked answers that. But a connection that is in use says it as an event as well, and an event
 * "error" that nobody listens to ends the whole process, with everything it is doing for everybody else.
 */
export function steady<T extends Pick<Pool,'on'>>(pool:T):T{
  // Nothing is logged here, because the details could contain the address of the database.
  const heard=()=>undefined;
  pool.on('error',heard);
  pool.on('connect',client=>{client.on('error',heard);});
  return pool;
}
