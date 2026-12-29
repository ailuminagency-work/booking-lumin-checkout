// @vitest-environment node
import { describe, expect, it } from "vitest";
import { createManagement } from "./paymentManagement";

const hosted = {host:"booking.example.test", channel:"hosted"};
const embedded = {host:"client.example.test", channel:"embedded"};
const add = {type:"addDomain", ...hosted};
const check = {type:"checkDomain", ...hosted};
const remove = {type:"removeDomain", ...hosted};
const methods = (card:boolean, applePay:boolean, googlePay:boolean) =>
  ({type:"methods", methods:{card, applePay, googlePay}});
const routing = {type:"routing", country:"DE", currency:"EUR", primary:"mock-merchant-a", fallback:false};
const disconnect = {type:"disconnect", confirmation:"Demo Services Co"};

function session(inFlight = 0) {
  const {read, execute} = createManagement(inFlight);
  const submit = (action:unknown) => execute(action, read().revision, crypto.randomUUID());
  return {read, execute, submit};
}

describe("isolated owner payment management", () => {
  it("keeps sessions independent and never exposes mutable references", () => {
    const a = session(), b = session();
    const pristine = b.read();
    const result = a.submit(add);
    result.domains.length = 0;
    a.read().payouts.length = 0;
    expect(a.read().domains).toHaveLength(1);
    expect(a.read().payouts).toEqual(pristine.payouts);
    expect(b.read()).toEqual(pristine);
  });
  it("reconciles a lost reply, rejects changed retries and prevents stale writers", () => {
    const {read,execute,submit} = session(), key = crypto.randomUUID();
    const saved = execute(add,0,key);
    expect(saved.revision).toBe(1);
    expect(execute(add,0,key)).toEqual(saved);
    expect(() => execute(remove,1,key)).toThrow(/already used/);
    expect(() => execute(remove,0,crypto.randomUUID())).toThrow(/changed/);
    expect(() => execute(remove,1,"invalid")).toThrow(/Invalid/);
    expect(read()).toEqual(saved);
    const newer = submit(check);
    expect(execute(add,0,key)).toEqual(newer);
    expect(read().revision).toBe(2);
  });
  it("normalizes assigned HTTPS hostnames and requires a separate check", () => {
    const {submit,read} = session();
    expect(submit({...add,host:" HTTPS://Booking.Example.Test/ "}).domains)
      .toEqual([{...hosted,status:"pending",checkedAt:null}]);
    expect(() => submit(add)).toThrow(/already registered/);
    expect(() => submit(methods(true,true,false))).toThrow(/Verify/);
    expect(submit(check).domains[0]).toMatchObject({status:"verified",checkedAt:expect.any(String)});
    expect(submit(check).domains).toHaveLength(1);
    expect(read().revision).toBe(3);
  });
  it.each(["localhost","127.0.0.1","client.example.test","https://unassigned.example.test",
    "http://booking.example.test","booking.example.test:443","https://booking.example.test/path",
    "booking.example.test.attacker.test","https://owner@booking.example.test","booking.example.test#frag",
    "booking.example.test?input=1","https://booking.example.test//"])("rejects a non-owned or invalid hosted name %s", host => {
    const {submit,read}=session();
    expect(() => submit({...add,host})).toThrow(/assigned/);
    expect(read().domains).toEqual([]);
  });
  it("protects the last valid wallet domain, even when another is pending", () => {
    const {submit,read}=session();
    expect(() => submit(methods(false,false,false))).toThrow(/at least one/);
    expect(() => submit(check)).toThrow(/Register/);
    submit(add);
    submit(check);
    const wallets = methods(false,true,true);
    submit(wallets);
    wallets.methods.applePay=false;
    expect(read().methods.applePay).toBe(true);
    submit({...add,...embedded});
    expect(() => submit(remove)).toThrow(/Disable wallets/);
    submit({...check,...embedded});
    expect(submit(remove).domains.map(d=>d.host)).toEqual([embedded.host]);
    expect(() => submit(disconnect)).toThrow(/domains/);
    submit(methods(true,false,false));
    expect(submit({...remove,...embedded}).domains).toHaveLength(0);
  });
  it("uses the existing market capabilities and never silently substitutes providers", () => {
    const {read,submit}=session();
    expect(read().routing.primary).toBe("auto");
    expect(submit(routing).routing).toMatchObject({country:"DE",primary:"mock-merchant-a"});
    expect(() => submit({...routing,primary:"mock-merchant-b"})).toThrow(/eligible/);
    expect(() => submit({...routing,country:"BR",currency:"BRL",primary:"auto"})).toThrow(/eligible/);
    expect(() => submit({...routing,fallback:true})).toThrow(/backup/);
    expect(submit({...routing,primary:"auto"}).routing.primary).toBe("auto");
    expect(read().revision).toBe(2);
  });
  it("keeps dashboard and readiness checks read-only and rejects live or charge instructions", () => {
    const {read,submit}=session();
    const prior = read();
    expect(submit({type:"dashboard"})).toEqual(prior);
    expect(submit({type:"readiness"}).blockers.length).toBeGreaterThan(0);
    for(const invalid of [null, {type:"dashboard",url:"https://external.invalid"},
      {type:"environment",mode:"live"},{type:"readiness",live:true},{type:"refund"},
      {...routing,retryUnknown:true},{...add,tenantId:"other"},
      {type:"methods",methods:{card:"true",applePay:false,googlePay:false}}])
      expect(() => submit(invalid)).toThrow(/Invalid/);
    expect(read()).toEqual(prior);
    expect(read().environment).toBe("test");
  });
  it("requires an exact confirmation and no in-flight payment, retaining payout history", () => {
    expect(() => session(1).submit(disconnect)).toThrow(/in-flight/);
    const {read,submit}=session();
    const prior=read();
    expect(() => submit({...disconnect,confirmation:"demo services co"})).toThrow(/exact/);
    expect(submit(disconnect).connected).toBe(false);
    for(const action of [add,routing,methods(true,false,false),{type:"dashboard"}])
      expect(() => submit(action)).toThrow(/connection|connected/);
    expect(read().payouts).toEqual(prior.payouts);
    expect(read().payouts.every(p=>p.destination.includes("••••"))).toBe(true);
    expect(submit({type:"restoreTestConnection"})).toMatchObject({connected:true,environment:"test",revision:2});
    expect(read().payouts).toEqual(prior.payouts);
  });
});
