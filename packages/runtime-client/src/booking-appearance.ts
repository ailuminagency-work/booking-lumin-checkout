// Private, business-wide appearance preferences. Nothing here publishes a form,
// creates a customer session, or replaces the pinned #bl1 guided-link contract.
export interface BookingAppearanceTheme {name:string; design:string}
export interface BookingAppearance {revision:number; design:string|null; themes:BookingAppearanceTheme[]}
export interface BookingAppearanceWrite {revision:number; design:string; name?:string}

type Request = (path:string, method:string, body:unknown, authenticated:boolean, signal:AbortSignal)=>Promise<unknown>;
type Receipt = BookingAppearance & {tenantId:string; mutationId:string|null};
const uuid=(value:unknown):value is string=>typeof value==='string'&&
  /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(value);
// Treat the codec as opaque here. Only the strict presentation decoder may
// interpret tokens, including after reads from a previously saved workspace.
const validDesign=(value:unknown):value is string=>typeof value==='string'&&
  value.length<=1800&&/^#bl5-[A-Za-z0-9_-]+$/.test(value);
const validName=(value:unknown):value is string=>typeof value==='string'&&value.length>0&&
  Array.from(value).length<=64&&value.trim()===value&&!/[\p{Cc}\p{Cs}\u2028\u2029\u202a-\u202e\u2066-\u2069]/u.test(value);
const exact=(value:unknown,keys:string[]):value is Record<string,unknown>=>!!value&&
  typeof value==='object'&&!Array.isArray(value)&&Object.keys(value).length===keys.length&&
  keys.every(key=>Object.hasOwn(value,key));

function validReceipt(row:unknown,tenantId:string):row is Receipt {
  if(!exact(row,['tenantId','revision','design','themes','mutationId'])||row.tenantId!==tenantId||
     typeof row.revision!=='number'||!Number.isSafeInteger(row.revision)||row.revision<0||
     !Array.isArray(row.themes)||row.themes.length>24)return false;
  if(row.revision===0)return row.design===null&&row.themes.length===0&&row.mutationId===null;
  if(!uuid(row.mutationId)||(row.design!==null&&!validDesign(row.design))||
     row.revision<row.themes.length+Number(row.design!==null)||(!row.design&&!row.themes.length))return false;
  const names=new Set<string>();
  for(const theme of row.themes){
    if(!exact(theme,['name','design'])||!validName(theme.name)||names.has(theme.name)||!validDesign(theme.design))return false;
    names.add(theme.name);
  }
  return true;
}

export function createBookingAppearance(request:Request, generation:()=>number) {
  return async (tenantId:string, write?:BookingAppearanceWrite):Promise<BookingAppearance>=>{
    if(!uuid(tenantId))throw new Error('Invalid business selection.');
    if(write!==undefined&&(!write||!Number.isSafeInteger(write.revision)||write.revision<0||
       write.revision>=Number.MAX_SAFE_INTEGER||!validDesign(write.design)||
       (write.name!==undefined&&!validName(write.name))))throw new Error('Invalid booking appearance or theme name.');
    const session=generation();
    const tenant=tenantId.toLowerCase();
    const input=write?{...write,mutationId:crypto.randomUUID()}:undefined;
    function checkSession(){
      if(session!==generation())throw new Error('Session changed. Reopen Booking Form.');
    }
    async function send(change?:typeof input):Promise<Receipt>{
      checkSession();
      const row=await request('/rest/v1/rpc/booking_appearance','POST',{
        p_tenant:tenant,p_expected_revision:change?.revision??null,p_design:change?.design??null,
        p_name:change?.name??null,p_mutation:change?.mutationId??null,
      },true,AbortSignal.timeout(15000));
      checkSession();
      if(!validReceipt(row,tenant))throw new Error('Could not verify the saved booking appearance.');
      return row;
    }
    if(input){
      // A lost reply may hide a successful commit. Never replay the writer.
      // A fresh read must prove our exact mutation, even for identical designs.
      try{await send(input);}catch{checkSession();}
    }
    const {revision,design,themes,mutationId}=await send();
    checkSession();
    if(input&&(mutationId!==input.mutationId||revision!==input.revision+1||
       (input.name===undefined?design:themes.find(t=>t.name===input.name)?.design)!==input.design)){
      throw new Error('Booking appearance changed or could not be verified. Reload before saving again.');
    }
    return {revision,design,themes};
  };
}
