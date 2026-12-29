import { describe, expect, it, vi } from "vitest";
import { createStripeTestInsights } from "../src/stripeTestInsights";

const key = "sk_test_" + "A".repeat(20);
const account = "acct_TestMerchant1";
const yes = { available:true, display_preference:{ preference:"off", value:"on" } };
const config = {
  object:"payment_method_configuration", livemode:false, is_default:true, active:true,
  card:yes, apple_pay:{...yes,available:false}, google_pay:{available:true,display_preference:{value:"off"}},
};
const domain = {
  object:"payment_method_domain", livemode:false, domain_name:"Pay.Example.Test", enabled:true,
  apple_pay:{status:"active"}, google_pay:{status:"inactive"},
};
const payout = {
  object:"payout", livemode:false, status:"in_transit", amount:1250, currency:"usd", arrival_date:1680652800,
  id:"hidden_id", metadata:{memo:"private"}, destination:"hidden_bank", description:"hidden_description",
};
type Page = { object:string; url:string; has_more:boolean; data:Record<string,unknown>[] };
function harness(alter?:(page:Page)=>void) {
  const transport = vi.fn<typeof fetch>(async url => {
    const path = new URL(String(url)).pathname;
    const row = path.endsWith("/payouts") ? payout : path.endsWith("/payment_method_domains") ? domain : config;
    const page:Page = {object:"list",url:path,has_more:false,data:[structuredClone(row)]};
    alter?.(page);
    return Response.json(page);
  });
  return {transport, read:createStripeTestInsights(key,transport)};
}

describe("Stripe test observations", () => {
  it("reads exactly three scoped resources and returns only display fields", async () => {
    const {transport,read} = harness(p=>{p.has_more=!p.url.endsWith("configurations")});
    expect(await read(account)).toEqual({
      methods:{card:true,applePay:false,googlePay:false},
      domains:[{host:"pay.example.test",enabled:true,applePay:"active",googlePay:"inactive"}], moreDomains:true,
      payouts:[{amountMinor:1250,currency:"USD",arrival:"2023-04-05",status:"in_transit"}], morePayouts:true,
    });
    expect(transport.mock.calls.map(([url])=>url)).toEqual([
      "https://api.stripe.com/v1/payment_method_configurations?limit=100",
      "https://api.stripe.com/v1/payment_method_domains?limit=100",
      "https://api.stripe.com/v1/payouts?limit=10",
    ]);
    for (const [,options] of transport.mock.calls) {
      expect(options).toEqual({
        method:"GET",redirect:"error",cache:"no-store",credentials:"omit",signal:expect.any(AbortSignal),
        headers:{"Stripe-Account":account,Authorization:"Bearer " + key},
      });
    }
  });
  it("rejects non-test credentials and invalid account pins before transport", async () => {
    const {read,transport} = harness();
    for (const input of ["","sk_"+"live_"+"A".repeat(20),key+"\r\n",key+"X Y"]) {
      expect(()=>createStripeTestInsights(input,transport)).toThrow(/test credentials/);
    }
    for (const id of ["acct_", "customer_account",account+"\n",account+"/other",account+" "]) {
      await expect(read(id)).rejects.toMatchObject({code:"CONNECTION_UNVERIFIED"});
    }
    expect(transport).not.toHaveBeenCalled();
  });
  it("keeps missing, ambiguous, inactive or paged method configurations unknown", async () => {
    for (const edit of [
      (p:Page)=>{p.data=[];}, (p:Page)=>{p.data.push({...config});},
      (p:Page)=>{p.data[0]!.active=false;}, (p:Page)=>{p.data[0]!.is_default=false;},
      (p:Page)=>{delete p.data[0]!.apple_pay;},(p:Page)=>{p.has_more=true;},
    ]) {
      const {read} = harness(p=>{if(p.url.endsWith("configurations"))edit(p)});
      expect((await read(account)).methods).toBeNull();
    }
  });
  it("does not infer a wallet status if the provider omitted it", async () => {
    const {read} = harness(p=>{if(p.url.endsWith("domains"))delete p.data[0]!.google_pay});
    expect((await read(account)).domains[0]?.googlePay).toBe("unknown");
  });
  it("rejects any response with a missing or non-test mode including nondefault records", async () => {
    for (const path of ["configurations","domains","payouts"]) {
      for (const livemode of [true,"false",undefined]) {
        const {read}=harness(p=>{if(p.url.endsWith(path))p.data.push({...p.data[0]!,is_default:false,livemode})});
        await expect(read(account)).rejects.toMatchObject({code:"PROVIDER_UNAVAILABLE"});
      }
    }
  });
  it.each(["localhost","127.0.0.1","a..test","test.test:443","a.test/path","https://x.test","x@y.test",
    "*.test","-bad.test","bad-.test","x".repeat(64)+".test","bad.test\n"])("rejects malformed domain %s",async host=>{
    const {read}=harness(p=>{if(p.url.endsWith("domains"))p.data[0]!.domain_name=host});
    await expect(read(account)).rejects.toMatchObject({code:"PROVIDER_UNAVAILABLE"});
  });
  it("rejects malformed envelopes and provider fields",async ()=>{
    const changes:((p:Page)=>void)[]=[
      p=>{p.object="error"},p=>{p.data[0]!.object="account"},p=>{p.url="/v1/accounts"},
      p=>{p.data=Array(101).fill(config)},p=>{p.data[0]!.arrival_date=1e17},
      p=>{p.data[0]!.amount=99.5},p=>{p.data[0]!.status="unknown"},p=>{p.data[0]!.currency="dollars"},
      p=>{p.data[0]!.enabled=1},p=>{p.data[0]!.active="false"},
    ];
    for (const edit of changes) await expect(harness(edit).read(account)).rejects.toMatchObject({code:"PROVIDER_UNAVAILABLE"});
  });
  it.each([
    ["isk",500,5],["ugx",12500,125],["huf",1000,1000],["twd",80000,80000],
    ["jpy",510,510],["eur",1250,1250],
  ] as const)("maps %s payout units to the shared currency scale",async (currency,amount,amountMinor)=>{
    const {read}=harness(p=>{if(p.url.endsWith("payouts"))Object.assign(p.data[0]!,{currency,amount})});
    expect((await read(account)).payouts[0]).toMatchObject({amountMinor,currency:currency.toUpperCase()});
  });
  it("rejects unsupported scales, negative and fractional whole-unit payouts",async ()=>{
    for(const [currency,amount] of [["zzz",200],["clf",200],["mga",200],["usd",-1],["isk",501],
      ["ugx",205],["huf",105],["twd",345]]) {
      const {read}=harness(p=>{if(p.url.endsWith("payouts"))Object.assign(p.data[0]!,{currency,amount})});
      await expect(read(account)).rejects.toMatchObject({code:"PROVIDER_UNAVAILABLE"});
    }
  });
  it("redacts credential-bearing failures and never retries",async ()=>{
    for(const failure of [new Error("Transport: "+key),new Response("not JSON"),Response.json({error:key},{status:403}),
      Response.json({error:key},{status:429}),Response.json({error:key},{status:500}),Response.redirect("https://example.test")]){
      const {read,transport}=harness();
      if(failure instanceof Error)transport.mockRejectedValueOnce(failure);
      else transport.mockResolvedValueOnce(failure);
      await expect(read(account)).rejects.toMatchObject({code:"PROVIDER_UNAVAILABLE",message:"Stripe test observations are unavailable"});
      expect(transport).toHaveBeenCalledTimes(3);
    }
  });
});
