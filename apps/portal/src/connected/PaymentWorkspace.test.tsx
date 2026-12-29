import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { SettingsError } from "@lumin/runtime-client";
import { PaymentWorkspace } from "./PaymentWorkspace";

const tenantId="11111111-1111-4111-8111-111111111111";
const checkedAt="2026-12-23T08:00:00.000Z";
const idle={status:"NOT_CONNECTED",checkedAt:null,revision:0,actions:[]};
function catalog(status="NOT_CONNECTED"){
  return {tenantId,mode:"SANDBOX",processors:[
    {...idle,id:"stripe",status,actions:status==="CONNECTED"?["refresh"]:["begin"],
      ...(status==="CONNECTED"?{checkedAt,revision:Date.parse(checkedAt)}:{})},
    {...idle,id:"paypal",actions:["begin"]},...["airwallex","mollie","mercado_pago"].map(id=>({...idle,id})),
  ]};
}
function fixture(status?:string) {
  const settings={
    paymentProcessors:vi.fn().mockResolvedValue(catalog(status)),
    read:vi.fn().mockResolvedValue({tenantId,name:"Only here",currency:"EUR",websiteUrl:"https://EXAMPLE.org/private?key=secret"}),
    journeyPaymentStatus:vi.fn().mockResolvedValue([{provider:"stripe_connect",health:"blocked",blockedReason:"charges_disabled",onboardingComplete:true,lastObservedAt:checkedAt}]),
    changePaymentProcessor:vi.fn().mockRejectedValue(new SettingsError("unknown")),
  };
  return {settings,authContextRevision:()=>4};
}
function show(client=fixture(),props:Partial<React.ComponentProps<typeof PaymentWorkspace>>={},path="/payments"){
  const view=render(<MemoryRouter initialEntries={[path]}>
    <PaymentWorkspace client={client} enabled tenantId={tenantId} role="BUSINESS_OWNER"
      canReadRecords canPreviewBookingForm canOpenServices {...props}><p>Original register</p></PaymentWorkspace>
  </MemoryRouter>);
  return {...view,...client.settings};
}
const panel=()=>within(screen.getByRole("dialog"));
const click=(label:string)=>fireEvent.click(panel().getByRole("button",{name:label}));
const open=async(label:string)=>{
  const button=await screen.findByRole("button",{name:label});
  button.focus();fireEvent.click(button);return button;
};
const escape=()=>fireEvent.keyDown(screen.getByRole("dialog"),{key:"Escape"});
afterEach(()=>{cleanup();vi.restoreAllMocks();vi.unstubAllGlobals();});

it("reads only saved connection observations in the limited staging workspace",async()=>{
  const api=show(fixture(),{enabled:false, savedOnly:true,canReadRecords:false,hasAttention:true});
  expect(await screen.findByText(/Blocked · Charges disabled/)).toBeVisible();
  expect(api.journeyPaymentStatus).toHaveBeenCalledWith(tenantId);
  fireEvent.click(screen.getByRole("button",{name:"Reload saved status"}));
  await waitFor(()=>expect(api.journeyPaymentStatus).toHaveBeenCalledTimes(2));
  fireEvent.click(screen.getByRole("link",{name:"Settings"}));
  expect(screen.getByText(/Provider setup, routing changes/)).toBeVisible();
  fireEvent.click(screen.getByRole("link",{name:"Transactions"}));
  expect(screen.getByRole("link",{name:"View bookings"})).toHaveAttribute("href","/bookings");
  expect(screen.queryByText("Original register")).toBeNull();
  expect(api.read).not.toHaveBeenCalled();
  expect(api.paymentProcessors).not.toHaveBeenCalled();
  expect(api.changePaymentProcessor).not.toHaveBeenCalled();
});

it("never reads saved owner observations for staff",()=>{
  const api=show(fixture(),{enabled:false,savedOnly:true,role:"BUSINESS_STAFF"});
  expect(screen.getByText("Connection management is restricted")).toBeVisible();
  expect(api.journeyPaymentStatus).not.toHaveBeenCalled();
});

it("uses one demo list and never mounts a connected reader or handoff in demo",async()=>{
  const client=show(fixture(),{demo:{name:"Demo",currency:"USD"}});
  expect(screen.getAllByText("Stripe")).toHaveLength(1);
  const opener=await open("Explore providers");
  for(const btn of panel().getAllByRole("button",{name:/^Select /}))expect(btn).toBeDisabled();
  expect(panel().getAllByRole("button",{name:/^Select /})).toHaveLength(5);
  escape();expect(opener).toHaveFocus();
  expect(client.paymentProcessors).not.toHaveBeenCalled();
  expect(client.changePaymentProcessor).not.toHaveBeenCalled();
});

it("reviews the exact provider offer and only requests the existing handoff on confirmation",async()=>{
  const api=show();
  await open("Connect provider");
  expect(panel().getByRole("button",{name:"Select Airwallex"})).toBeDisabled();
  click("Select Stripe");
  expect(panel().getByText("Only here")).toBeVisible();
  expect(panel().getByText("example.org")).toBeVisible();
  expect(screen.getByRole("dialog").textContent).not.toContain("secret");
  click("Cancel");
  expect(api.changePaymentProcessor).not.toHaveBeenCalled();
  await open("Connect provider");click("Select Stripe");
  click("Continue to Stripe");
  expect(await panel().findByRole("alert")).toHaveTextContent("Authorization could not be confirmed");
  expect(api.changePaymentProcessor).toHaveBeenCalledExactlyOnceWith(tenantId,{action:"begin",id:"stripe",revision:0});
  click("Reload processors");
  await waitFor(()=>expect(api.paymentProcessors).toHaveBeenCalledTimes(2));
  expect(panel().queryByRole("button",{name:"Continue to Stripe"})).toBeNull();
  expect(api.changePaymentProcessor).toHaveBeenCalledTimes(1);
});

it("PayPal always requires fresh consent and a pending request cannot be submitted twice",async()=>{
  const client=fixture();client.settings.changePaymentProcessor.mockReturnValue(new Promise(()=>{}));
  show(client);await open("Connect provider");click("Select PayPal");
  expect(panel().getByRole("button",{name:"Continue to PayPal"})).toBeDisabled();
  fireEvent.click(panel().getByRole("checkbox"));escape();
  await open("Connect provider");click("Select PayPal");
  expect(panel().getByRole("checkbox")).not.toBeChecked();
  fireEvent.click(panel().getByRole("checkbox"));click("Continue to PayPal");click("Continue to PayPal");
  expect(client.settings.changePaymentProcessor).toHaveBeenCalledExactlyOnceWith(tenantId,
    {action:"begin",id:"paypal",revision:0,shareSetup:true});
});

it("does not authorize a provider with missing tenant settings",async()=>{
  const client=fixture();client.settings.read.mockRejectedValue(new SettingsError("unsupported"));
  show(client);await open("Connect provider");
  expect(panel().getByRole("button",{name:"Select Stripe"})).toBeDisabled();
  expect(client.settings.changePaymentProcessor).not.toHaveBeenCalled();
});

it("keeps the submission lock after closing and obtains new facts before reusing an offer",async()=>{
  const client=fixture();
  let fail!:()=>void;
  client.settings.changePaymentProcessor.mockImplementation(()=>new Promise((_,reject)=>{
    fail=()=>reject(new SettingsError("unknown"));
  }));
  show(client);await open("Connect provider");click("Select Stripe");click("Continue to Stripe");escape();
  expect(screen.getByRole("button",{name:"Connect provider"})).toBeDisabled();
  expect(client.settings.paymentProcessors).toHaveBeenCalledTimes(1);
  client.settings.paymentProcessors.mockResolvedValue(catalog("AUTHORIZING"));
  fail();
  expect(await screen.findByText("Authorization pending")).toBeVisible();
  expect(client.settings.changePaymentProcessor).toHaveBeenCalledTimes(1);
  expect(client.settings.paymentProcessors).toHaveBeenCalledTimes(2);
});

it("does not infer payouts for a connected PayPal account",async()=>{
  const client=fixture();
  const data=catalog("CONNECTED");
  data.processors[0]!.id="paypal";data.processors[1]!.id="stripe";
  client.settings.paymentProcessors.mockResolvedValue(data);
  show(client);await open("Manage");
  expect(panel().getByText("Test charges").nextElementSibling).toHaveTextContent("Enabled");
  expect(panel().getByText("Test payouts").nextElementSibling).toHaveTextContent("Unverified");
});

it("keeps pending authorization separate from successful account verification and supports only readback on refresh",async()=>{
  const client=fixture("AUTHORIZING");
  show(client);
  expect(await screen.findByText("Authorization pending")).toBeVisible();
  expect(screen.queryByText("Test connection verified")).toBeNull();
  await open("Manage");
  client.settings.paymentProcessors.mockResolvedValue(catalog("CONNECTED"));
  click("Reload saved status");
  expect(await screen.findByText("Test connection verified")).toBeVisible();
  expect(panel().getByText(/Dashboard unavailable/)).toBeVisible();
  expect(panel().getAllByText("Enabled")).toHaveLength(2);
  expect(panel().getByRole("link",{name:"Verify in payment settings"})).toHaveAttribute("href","/settings/payments");
  for(const section of ["Payment methods","Domains","Payouts","Advanced"])fireEvent.click(panel().getByText(section,{selector:"summary"}));
  expect(panel().getByRole("link",{name:"Review website settings"})).toHaveAttribute("href","/settings/domains");
  expect(panel().getByRole("link",{name:"Open payment settings"})).toHaveAttribute("href","/settings/payments");
  expect(panel().getByText(/Disconnect unavailable/)).toBeVisible();
  expect(panel().queryByRole("button",{name:/disconnect|remove|refund|dashboard/i})).toBeNull();
  escape();expect(screen.getByRole("button",{name:"Manage"})).toHaveFocus();
  expect(client.settings.changePaymentProcessor).not.toHaveBeenCalled();
});

it("keeps the prior check dated on a failed read and recovers without any write",async()=>{
  const api=show(fixture("CONNECTED"));await open("Manage");
  api.paymentProcessors.mockRejectedValueOnce(new Error("confidential provider response"));
  click("Reload saved status");
  expect(await panel().findByText(/Previous observation/)).toHaveTextContent("Stripe");
  expect(panel().getByText(/Previous observation/).querySelector("time")).toHaveAttribute("datetime",checkedAt);
  expect(screen.queryByText(/confidential/)).toBeNull();
  expect(screen.queryByText("Test connection verified")).toBeNull();
  click("Retry check");
  expect(await panel().findByText("Account information")).toBeVisible();
  expect(api.changePaymentProcessor).not.toHaveBeenCalled();
});

it("reports partial checks and copies only a redacted allowlist",async()=>{
  const writeText=vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal("navigator",{clipboard:{writeText}});
  show(fixture("CONNECTED"));await screen.findByText("Test connection verified");
  fireEvent.click(screen.getAllByRole("button",{name:"Diagnostics"})[0]!);
  expect(panel().getByText(/Charges disabled/)).toBeVisible();
  expect(panel().getByText(/Partial results/)).toBeVisible();
  expect(panel().getByText(/No event history/)).toBeVisible();
  click("Copy redacted details");
  await panel().findByText("Redacted details copied.");
  const payload=writeText.mock.calls[0]![0];
  expect(payload).toContain("stripe");
  for(const id of ["example.org","Only here","private","secret",tenantId])expect(payload).not.toContain(id);
});

it("preserves the query on tab navigation and leaves routing, currency and live access read-only",async()=>{
  const api=show(fixture("CONNECTED"),{},"/payments?search=ABC&state=pending");
  const nav=within(screen.getByRole("navigation",{name:"Payments sections"}));
  expect(nav.getByRole("link",{name:"Transactions"})).toHaveAttribute("aria-current","page");
  expect(api.paymentProcessors).not.toHaveBeenCalled();
  fireEvent.click(nav.getByText("Settings"));
  expect(screen.queryByText("Original register")).toBeNull();
  for (const label of ["Defaults and currency","Payment routing","Environment","Security and advanced diagnostics"])
    fireEvent.click(screen.getByText(label,{selector:"summary"}));
  expect(await screen.findByText("EUR")).toBeVisible();
  expect(screen.getByRole("link",{name:"Open Services"})).toHaveAttribute("href","/services");
  expect(screen.getByText(/Never automatically retry/)).toBeVisible();
  expect(screen.queryByRole("switch")).toBeNull();
  await open("Review environment");expect(panel().getByText("Live environment unavailable")).toBeVisible();escape();
  expect(nav.getByText("Transactions")).toHaveAttribute("href","/payments?search=ABC&state=pending&tab=transactions");
  fireEvent.click(nav.getByText("Transactions"));
  expect(screen.getByText("Original register")).toBeVisible();
  expect(api.changePaymentProcessor).not.toHaveBeenCalled();
});

it.each([false,true])("offers manual guidance and scopes the operator link to verified access %s",async assistantAvailable=>{
  show(fixture(),{assistantAvailable});await open("Ask Lumin");
  expect(!!panel().queryByRole("link",{name:"Open Operator AI"})).toBe(assistantAvailable);
  expect(panel().queryByRole("button",{name:"Send"})).toBeNull();
  fireEvent.click(panel().getByText("Why is Apple Pay unavailable?"));click("Review domain setup");
  expect(panel().getByText(/separate provider verification/)).toBeVisible();
  expect(panel().queryByRole("textbox")).toBeNull();
});

it.each([{role:"BUSINESS_STAFF"},{enabled:false}])("does not mount provider reads or controls with restricted access %o",props=>{
  const api=show(fixture(),props);
  expect(screen.getByText("Original register")).toBeVisible();
  expect(screen.queryByText("Test environment")).toBeNull();
  expect(screen.queryByRole("button")).toBeNull();
  expect(api.read).not.toHaveBeenCalled();expect(api.paymentProcessors).not.toHaveBeenCalled();
  expect(api.journeyPaymentStatus).not.toHaveBeenCalled();
});
