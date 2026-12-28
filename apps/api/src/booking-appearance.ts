import type {Pool} from 'pg';
import {z} from 'zod';
import {decodeAppearance} from '@lumin/workflow';
import {FlowError} from './repository';

const Id=z.guid().transform(value=>value.toLowerCase()),Design=z.string().max(1800).regex(/^#bl5-[A-Za-z0-9_-]+$/);
export const BookingAppearance=z.strictObject({
  tenantId:Id,revision:z.number().int().min(0),mutationId:Id.nullable(),design:Design.nullable(),
  themes:z.array(z.strictObject({name:z.string().min(1).max(64),design:Design})).max(24),
});
export type BookingAppearance=z.output<typeof BookingAppearance>;
export interface BookingAppearanceApi {
  read(actor:string,tenant:string):Promise<BookingAppearance>;
  /** Without a name it becomes the look of the business. With one it is kept as a theme, and the look stays. */
  write(actor:string,tenant:string,input:{revision:number;design:string;name:string|null;mutationId:string}):Promise<BookingAppearance>;
}

/**
 * The saved look of the booking forms, through the same database function as the Booking Form page (0183). That function only
 * answers a signed-in owner and checks the membership itself. So the server, which has verified who is asking, calls it the
 * way the Portal's own request arrives there: as the role of browsers, with the id of this owner. A login that may not take
 * that role has no such part, which is said and not guessed.
 */
export function createBookingAppearanceApi(pool:Pool):BookingAppearanceApi{
  async function call(actor:string,tenant:string,values:readonly (string|number|null)[],retry=true):Promise<BookingAppearance>{
    const scope=z.tuple([Id,Id]).safeParse([actor,tenant]);
    if(!scope.success)throw new FlowError('INVALID_REQUEST');
    const client=await pool.connect();
    let broken=false,entered=false;
    try{
      await client.query('begin');
      await client.query("set local lock_timeout='3s'; set local statement_timeout='8s'");
      await client.query('set local role authenticated');
      entered=true;
      await client.query("select set_config('request.jwt.claims',$1,true)",[JSON.stringify({sub:scope.data[0],role:'authenticated'})]);
      const {rows}=await client.query('select public.booking_appearance($1::uuid,$2::bigint,$3::text,$4::text,$5::uuid) as data',[scope.data[1],...values]);
      // Inside an approval the transaction goes on: nothing after this may still speak for the browser.
      await client.query("select set_config('request.jwt.claims','',true)");
      await client.query('set local role service_role');
      const data=BookingAppearance.safeParse(rows[0]?.data);
      if(!data.success||data.data.tenantId!==scope.data[1])throw new FlowError('INTERNAL_ERROR');
      await client.query('commit');
      return data.data;
    }catch(error){
      try{await client.query('rollback');}catch{broken=true;}
      if(error instanceof FlowError)throw error;
      const code=(error as {code?:string}|null)?.code;
      if(!broken&&retry&&(code==='55P03'||code==='40P01'))return call(actor,tenant,values,false);
      // 42883: this database does not have the function yet.
      throw new FlowError(code==='42883'||code==='42501'&&!entered?'UNSUPPORTED_CONFIG':code==='42501'?'FORBIDDEN':code==='40001'?'CONFLICT':code==='22023'?'INVALID_REQUEST':'INTERNAL_ERROR');
    }finally{client.release(broken);}
  }
  return {
    read:(actor,tenant)=>call(actor,tenant,[null,null,null,null]),
    async write(actor,tenant,{revision,design,name,mutationId}){
      // The page refuses to open a design it cannot read, so none may ever be saved. A theme never holds a logo.
      const look=decodeAppearance(design);
      if(!look||name!==null&&look.logoId!==undefined)throw new FlowError('INVALID_REQUEST');
      const saved=await call(actor,tenant,[revision,design,name,mutationId]);
      if(saved.revision!==revision+1||saved.mutationId!==mutationId.toLowerCase()||(name===null?saved.design:saved.themes.find(theme=>theme.name===name)?.design)!==design)throw new FlowError('INTERNAL_ERROR');
      return saved;
    },
  };
}
