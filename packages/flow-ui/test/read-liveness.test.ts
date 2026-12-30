import {afterEach,expect,it,vi} from 'vitest';
import {createFlowClient,FLOW_READ_TIMEOUT_MS} from '../src/client';
const id='11111111-1111-4111-8111-111111111111';
afterEach(()=>vi.useRealTimers());
it('bounds an ordinary read without replay and rejects a late abort-ignoring result',async()=>{
 vi.useFakeTimers();let finish!:(r:Response)=>void;const fetcher=vi.fn<typeof fetch>(()=>new Promise(r=>finish=r));
 const client=createFlowClient('https://api.example',false,fetcher);const pending=client.services('synthetic',id),failure=expect(pending).rejects.toMatchObject({code:'INTERNAL_ERROR'});
 await vi.advanceTimersByTimeAsync(FLOW_READ_TIMEOUT_MS-1);expect(fetcher.mock.calls[0]![1]!.signal!.aborted).toBe(false);
 await vi.advanceTimersByTimeAsync(1);await failure;expect(fetcher.mock.calls[0]![1]!.signal!.aborted).toBe(true);
 finish(new Response(JSON.stringify({ok:true,data:{services:[]}})));await Promise.resolve();expect(fetcher).toHaveBeenCalledTimes(1);expect(vi.getTimerCount()).toBe(0);
});
it('invalidates a pending catalog read immediately and clears its timer',async()=>{
 vi.useFakeTimers();const fetcher=vi.fn<typeof fetch>(()=>new Promise(()=>{}));const client=createFlowClient('https://api.example',false,fetcher);
 const pending=client.services('synthetic',id),failure=expect(pending).rejects.toMatchObject({code:'UNAUTHENTICATED'});client.invalidate();await failure;
 expect(fetcher.mock.calls[0]![1]!.signal!.aborted).toBe(true);expect(fetcher).toHaveBeenCalledTimes(1);expect(vi.getTimerCount()).toBe(0);
});
it('rejects session bodies above the bounded envelope and invalid UTF-8',async()=>{
 for(const body of [new Uint8Array(2*1024*1024+1),new Uint8Array([0xff,0xfe])]){
  const fetcher=vi.fn<typeof fetch>(async()=>new Response(body));const client=createFlowClient('https://api.example',false,fetcher);
  await expect(client.session(id)).rejects.toMatchObject({code:'INTERNAL_ERROR'});expect(fetcher).toHaveBeenCalledTimes(1);
 }
});
