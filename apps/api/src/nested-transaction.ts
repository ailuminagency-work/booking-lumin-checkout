import type {Pool,PoolClient,QueryResult} from 'pg';

/**
 * Lets an existing owner module run inside a transaction that is already open.
 *
 * Every owner module takes a client from the pool and opens, commits and rolls
 * back its own transaction. Behind this pool those three statements become a
 * savepoint on the caller's connection, so the module's change and the caller's
 * own rows are committed together or not at all. If the module refuses, only
 * its own work is undone and the caller can still record why.
 *
 * Two things to know:
 * - `set local role` and the timeouts of the module stay in force for the rest
 *   of the outer transaction, because releasing a savepoint keeps them.
 * - Locks the module took are held until the outer transaction ends.
 */
export function nestedPool(client:PoolClient):Pool{
  let sequence=0;
  const connect=async()=>{
    const name='nested_'+(++sequence);
    let open=false;
    const query=async(text:string,values?:unknown[]):Promise<QueryResult>=>{
      const begin=/^\s*begin\b([^;]*)/i.exec(text);
      if(begin){
        // A savepoint inherits the isolation of the outer transaction. Refuse
        // anything stricter instead of quietly running it with less.
        if(open||!/^\s*(?:isolation level read committed)?\s*$/i.test(begin[1]!))
          throw new Error('NESTED_TRANSACTION_UNSUPPORTED');
        // Set first: if a later statement of the same text fails, the module's
        // rollback must still find the savepoint and free the outer transaction.
        open=true;
        return client.query('savepoint '+name+text.slice(begin[0].length));
      }
      if(/^\s*commit\s*;?\s*$/i.test(text)){
        if(!open)throw new Error('NESTED_TRANSACTION_NOT_OPEN');
        const result=await client.query('release savepoint '+name);
        open=false;
        return result;
      }
      if(/^\s*rollback\s*;?\s*$/i.test(text)){
        // Modules roll back in their error path even when `begin` itself failed.
        if(!open)return client.query('select 1 where false');
        open=false;
        await client.query('rollback to savepoint '+name);
        return client.query('release savepoint '+name);
      }
      if(!open)throw new Error('NESTED_TRANSACTION_NOT_OPEN');
      return client.query(text,values);
    };
    return {query,release:()=>undefined};
  };
  return {connect} as unknown as Pool;
}
