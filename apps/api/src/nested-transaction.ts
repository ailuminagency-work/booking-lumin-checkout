import type {Pool,PoolClient,QueryResult} from 'pg';

export interface NestedPool extends Pool {
  /** SQLSTATE of the last statement that failed since a module last began. Modules turn a short wait for a lock into the same answer as a real refusal. */
  readonly failure:string|null;
}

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
export function nestedPool(client:PoolClient):NestedPool{
  let sequence=0,running:string|null=null,failure:string|null=null;
  const send=async(text:string,values?:unknown[]):Promise<QueryResult>=>{
    try{return await client.query(text,values);}
    catch(error){failure=String((error as {code?:unknown}|null)?.code??'')||null;throw error;}
  };
  const connect=async()=>{
    const name='nested_'+(++sequence);
    const query=async(text:string,values?:unknown[]):Promise<QueryResult>=>{
      const begin=/^\s*begin\b([^;]*)/i.exec(text);
      if(begin){
        // A savepoint inherits the isolation of the outer transaction. Refuse
        // anything stricter instead of quietly running it with less. Two modules
        // side by side would undo each other's work on this one connection.
        if(running||!/^\s*(?:isolation level read committed)?\s*$/i.test(begin[1]!))
          throw new Error('NESTED_TRANSACTION_UNSUPPORTED');
        // Set first: if a later statement of the same text fails, the module's
        // rollback must still find the savepoint and free the outer transaction.
        running=name;failure=null;
        return send('savepoint '+name+text.slice(begin[0].length));
      }
      const open=running===name;
      if(/^\s*commit\s*;?\s*$/i.test(text)){
        if(!open)throw new Error('NESTED_TRANSACTION_NOT_OPEN');
        const result=await send('release savepoint '+name);
        running=null;
        return result;
      }
      if(/^\s*rollback\s*;?\s*$/i.test(text)){
        // Modules roll back in their error path even when `begin` itself failed.
        if(!open)return client.query('select 1 where false');
        running=null;
        await client.query('rollback to savepoint '+name);
        return client.query('release savepoint '+name);
      }
      if(!open)throw new Error('NESTED_TRANSACTION_NOT_OPEN');
      return send(text,values);
    };
    return {query,release:()=>undefined};
  };
  return {connect,get failure(){return failure;}} as unknown as NestedPool;
}
