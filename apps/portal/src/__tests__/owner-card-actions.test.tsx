import {afterEach,expect,it,vi} from "vitest";
import {cleanup,fireEvent,render,screen} from "@testing-library/react";
import {MemoryRouter} from "react-router-dom";
import {PortalRoutes} from "../components/PortalRoutes";
import {PortalProvider} from "../components/PortalProvider";
import {createStore,demoContext} from "../data/mockTenant";
import {listBookings,listServices} from "../data/api";

afterEach(()=>{cleanup();vi.restoreAllMocks();localStorage.clear();});
function visit(path:string,store=createStore()){
  return render(<MemoryRouter initialEntries={[path]}><PortalProvider store={store} ctx={demoContext}>
    <PortalRoutes mode="demo"/>
  </PortalProvider></MemoryRouter>);
}
const ready=(name:string)=>screen.findByRole("heading",{name},{timeout:5000});

it("opens the dashboard filters on the records used for the totals",async()=>{
  visit("/");
  await ready("Dashboard");
  expect(screen.getByRole("link",{name:"View upcoming"})).toHaveAttribute("href","/bookings?period=upcoming");
  expect(screen.getByRole("link",{name:"Event history"})).toHaveAttribute("href","/communications#comms-events-heading");
  fireEvent.click(screen.getByRole("link",{name:"View breakdown"}));
  await ready("Bookings");
  expect(screen.getByText(/Confirmed in the next 7 days/)).toBeVisible();
});

it("restores a booking and recovers if the requested record does not belong to this workspace",async()=>{
  const store=createStore(),record=listBookings(demoContext,{},store)[0]!;
  visit("/bookings/"+record.id,store);
  expect(await screen.findByRole("dialog",{name:"Booking "+record.reference})).toBeVisible();
  cleanup();
  visit("/bookings/missing",store);
  await ready("Bookings");
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.getByRole("alert")).toBeVisible();
});

it("saves only a test enquiry, reopens it and keeps it separate from bookings",async()=>{
  const store=createStore(),count=store.bookings.length;
  visit("/leads",store);
  fireEvent.click(await screen.findByRole("button",{name:"Add lead"}));
  fireEvent.change(screen.getByLabelText("Contact name"),{target:{value:"Test owner"}});
  fireEvent.change(screen.getByLabelText("Contact email"),{target:{value:"owner@example.test"}});
  const service=listServices(demoContext,store).find(s=>s.active)!;
  fireEvent.change(screen.getByRole("combobox"),{target:{value:service.id}});
  fireEvent.click(screen.getByRole("button",{name:"Save lead"}));
  fireEvent.click(await screen.findByRole("button",{name:"Mark contacted"}));
  expect(screen.getByRole("link",{name:"Open booking form"})).toHaveAttribute("href","/book/"+service.id);
  cleanup();visit("/leads",store);
  fireEvent.click(await screen.findByRole("link",{name:"Test owner"}));
  expect(screen.getByText(/owner@example.test .*Contacted/)).toBeVisible();
  fireEvent.click(screen.getByRole("button",{name:"Close lead"}));
  expect(screen.queryByRole("link",{name:"Open booking form"})).toBeNull();
  expect(store.bookings.length).toBe(count);
});

it("exports the selected booking only, without claiming an invoice or accepting an unknown id",async()=>{
  const store=createStore(),record=listBookings(demoContext,{},store)[1]!;
  visit("/documents?booking="+record.id,store);
  const file=await screen.findByRole("link",{name:"Download summary"});
  const text=decodeURIComponent(file.getAttribute("href")!);
  expect(text).toContain(record.reference);
  expect(text).toContain("Not an invoice");
  expect(screen.getByRole("link",{name:"Open booking"})).toHaveAttribute("href","/bookings/"+record.id);
  cleanup();visit("/documents?booking=missing",store);
  await ready("Booking summary");
  expect(screen.queryByRole("link",{name:"Download summary"})).toBeNull();
});

it("does not report success on storage failure, stale edits or discarded notes",async()=>{
  visit("/policies");
  const edit=async(text:string)=>{
    fireEvent.change(await screen.findByRole("textbox",{name:"Working notes"}),{target:{value:text}});
    fireEvent.click(screen.getByRole("button",{name:"Save notes"}));
  };
  vi.spyOn(Storage.prototype,"setItem").mockImplementationOnce(()=>{throw new Error("quota");});
  await edit("First");
  expect(screen.getByRole("alert")).toHaveTextContent("could not be verified");
  expect(screen.queryByText(/Notes saved in this browser/)).toBeNull();
  fireEvent.click(screen.getByRole("button",{name:"Reload saved notes"}));
  await edit("Next");
  expect(screen.getByText(/Notes saved in this browser/)).toBeVisible();
  const key=Object.keys(localStorage).find(key=>key.includes("policy-notes"))!;
  localStorage.setItem(key,JSON.stringify("Newer"));
  await edit("Stale");
  expect(screen.getByRole("alert")).toHaveTextContent("Another tab");
  expect(localStorage.getItem(key)).toBe(JSON.stringify("Newer"));
  fireEvent.click(screen.getByRole("button",{name:"Reload saved notes"}));
  fireEvent.click(screen.getByRole("button",{name:"Discard changes"}));
  expect(screen.getByRole("textbox",{name:"Working notes"})).toHaveValue("Newer");
});
