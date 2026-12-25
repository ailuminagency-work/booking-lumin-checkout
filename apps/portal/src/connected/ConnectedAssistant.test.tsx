import {cleanup,fireEvent,render,screen,waitFor,within} from "@testing-library/react";
import {MemoryRouter} from "react-router-dom";
import {afterEach,expect,it,vi} from "vitest";
import {createAssistantFixture,FIXTURE_TENANT as tenant} from "@lumin/runtime-client/src/assistant-fixture";
import {ConnectedAssistant} from "./ConnectedAssistant";
import {useAssistantAccess} from "./useAssistantAccess";
import type {AssistantClient} from "@lumin/runtime-client";

function Owner({assistant,actor}:{assistant:AssistantClient;actor:string}){
  const access=useAssistantAccess(assistant,tenant,1);
  return <MemoryRouter>{access.available&&<ConnectedAssistant key={actor} actor={actor} assistant={assistant} tenant={tenant} access={access}/>}</MemoryRouter>;
}
afterEach(()=>{cleanup();sessionStorage.clear();vi.restoreAllMocks();});

it("recovers unsent words only for the owner who wrote them and never sends automatically",async()=>{
  const client=createAssistantFixture("new-business",{pace:0});
  const send=vi.spyOn(client,"send");
  const open=async(actor:string)=>{
    render(<Owner assistant={client} actor={actor}/>);
    return screen.findByRole("textbox",{name:"Question"});
  };
  fireEvent.change(await open("one"),{target:{value:"Private draft"}});
  cleanup();expect(await open("two")).toHaveValue("");
  cleanup();expect(await open("one")).toHaveValue("Private draft");
  expect(send).not.toHaveBeenCalled();
});

it("requires a decision and reconciles dependent cards on rejection",async()=>{
  const client=createAssistantFixture("set-up",{pace:0});
  const decide=vi.spyOn(client,"decide");
  render(<Owner assistant={client} actor="owner"/>);
  const group=await screen.findByRole("region",{name:"Conversation"});
  const reject=(await within(group).findAllByRole("button",{name:"Reject"}))[0]!;
  expect(decide).not.toHaveBeenCalled();
  fireEvent.click(reject);
  await waitFor(()=>expect(document.getElementById("proposal-1")).toHaveAttribute("data-state","rejected"));
  expect(document.getElementById("proposal-2")).toHaveAttribute("data-state","withdrawn");
  expect(document.getElementById("proposal-4")).toHaveAttribute("data-state","waiting");
  expect(decide).toHaveBeenCalledTimes(1);
});

it("requires an explicit resend after an uncertain question, preserving its identity",async()=>{
  const client=createAssistantFixture("conversation",{pace:0,fault:"question-lost"});
  const send=vi.spyOn(client,"send");
  render(<Owner assistant={client} actor="owner"/>);
  fireEvent.change(await screen.findByRole("textbox",{name:"Question"}),{target:{value:"Review our setup"}});
  fireEvent.click(screen.getByRole("button",{name:"Send"}));
  const retry=await screen.findByRole("button",{name:"Send again"});
  expect(send).toHaveBeenCalledTimes(1);
  fireEvent.click(retry);
  expect(send).toHaveBeenCalledTimes(2);
  expect(send.mock.calls[1]?.[1].input).toEqual(send.mock.calls[0]?.[1].input);
  expect(send.mock.calls[1]?.[1].turnId).toBeTruthy();
  await screen.findByRole("textbox",{name:"Question"});
});
