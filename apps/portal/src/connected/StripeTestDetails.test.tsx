import { afterEach, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { ProcessorId } from "@lumin/contracts";
import { PaymentWorkspace } from "./PaymentWorkspace";

const tenantId="11111111-1111-4111-8111-111111111111";
const revision=Date.now()-5000;
const check="Check test account details";
const details=()=>({
  tenantId,revision,mode:"SANDBOX",provider:"stripe",observedAt:new Date().toISOString(),
  methods:{card:true,applePay:true,googlePay:false},
  domains:[{host:"booking.example.test",enabled:true,applePay:"inactive",googlePay:"unknown"}],
  payouts:[{amountMinor:5100,currency:"JPY",arrival:"2026-12-30",status:"pending"}],
  morePayouts:true,moreDomains:true,
});
afterEach(()=>{cleanup();vi.useRealTimers();vi.unstubAllEnvs();});

async function manage(provider="stripe",status="CONNECTED",flag="true"){
  vi.stubEnv("VITE_PAYMENT_TEST_DETAILS",flag);
  const read=vi.fn().mockResolvedValue(details());
  const client={authContextRevision:()=>1,settings:{
    stripeTestDetails:read,
    paymentProcessors:vi.fn().mockResolvedValue({
      tenantId,mode:"SANDBOX",
      processors:ProcessorId.options.map(id=>id===provider?
        {id,status,revision,checkedAt:new Date(revision).toISOString(),actions:["refresh"]}:
        {id,status:"NOT_CONNECTED",revision:0,checkedAt:null,actions:[]}),
    }),
  }};
  render(<MemoryRouter initialEntries={["/payments"]}>
    <PaymentWorkspace tenantId={tenantId} client={client} role="BUSINESS_OWNER" enabled canReadRecords>
      <p>Register</p>
    </PaymentWorkspace>
  </MemoryRouter>);
  fireEvent.click(await screen.findByRole("button",{name:"Manage"}));
  return {read,dialog:within(screen.getByRole("dialog"))};
}

it("requires a verified Stripe connection and the explicit development flag",async()=>{
  for(const args of [["paypal"],["stripe","DEGRADED"],["stripe","CONNECTED","false"]]){
    const {read,dialog}=await manage(...args);
    expect(dialog.queryByRole("button",{name:check})).toBeNull();
    expect(read).not.toHaveBeenCalled();
    cleanup();
  }
});

it("reads on demand, separates wallet eligibility from configuration and expires without polling",async()=>{
  const {read,dialog}=await manage();
  expect(read).not.toHaveBeenCalled();
  expect(dialog.getByText(/Card acceptance/)).toBeInTheDocument();
  const button=dialog.getByRole("button",{name:check});
  vi.useFakeTimers();
  await act(async()=>{fireEvent.click(button);fireEvent.click(button);});
  expect(read).toHaveBeenCalledExactlyOnceWith(tenantId,revision);
  for(const label of ["Payment methods","Domains","Payouts"])fireEvent.click(dialog.getByText(label,{selector:"summary"}));
  expect(dialog.getByText("booking.example.test")).toBeVisible();
  expect(dialog.getByText("Inactive")).toBeVisible();
  expect(dialog.getByText("Unknown")).toBeVisible();
  expect(dialog.getByText(/JPY\s*5,100$/)).toBeVisible();
  expect(dialog.getByText("Pending")).toBeVisible();
  expect(dialog.getAllByText(/Only the first page/)).toHaveLength(2);
  expect(dialog.queryByRole("switch")).toBeNull();
  act(()=>vi.advanceTimersByTime(61000));
  expect(dialog.getByText(/check has expired/)).toBeVisible();
  expect(dialog.queryByText("booking.example.test")).toBeNull();
  expect(read).toHaveBeenCalledTimes(1);
});

it("drops old facts on a failed refresh without displaying the raw error",async()=>{
  const {read,dialog}=await manage();
  const button=dialog.getByRole("button",{name:check});
  fireEvent.click(button);
  await dialog.findByText("booking.example.test");
  read.mockRejectedValueOnce(new Error("private provider response"));
  fireEvent.click(button);
  expect(await dialog.findByText(/Test account details are unavailable/)).toBeVisible();
  expect(dialog.queryByText(/private provider response|booking.example.test/)).toBeNull();
  expect(read).toHaveBeenCalledTimes(2);
});
