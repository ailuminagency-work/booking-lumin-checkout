import {cleanup,fireEvent,render,screen,waitFor,within} from "@testing-library/react";
import {MemoryRouter} from "react-router-dom";
import {afterEach,expect,it,vi} from "vitest";
import {createAssistantFixture,FIXTURE_TENANT as tenant} from "@lumin/runtime-client/src/assistant-fixture";
import {ConnectedAssistant} from "./ConnectedAssistant";
import {useAssistantAccess} from "./useAssistantAccess";
import {AssistantError,type AssistantClient} from "@lumin/runtime-client";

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
  expect(send.mock.calls[1]?.[1]).toEqual(send.mock.calls[0]?.[1]);
  // Await the actual stream completion. The recorded reply can take longer
  // than the default DOM timeout on parallel runners.
  await screen.findByRole("textbox",{name:"Question"},{timeout:5000});
  expect(send).toHaveBeenCalledTimes(2);
},10000);

it("refreshes decisions from another tab and keeps the unsent question",async()=>{
  const client=createAssistantFixture("set-up",{pace:0});
  render(<Owner assistant={client} actor="owner"/>);
  const input=await screen.findByRole("textbox",{name:"Question"});
  fireEvent.change(input,{target:{value:"Do not send this"}});
  const [first]=(await client.proposals(tenant,{waiting:true})).proposals.filter(p=>p.number===1);
  await client.decide(tenant,first!,"reject");
  expect(document.getElementById("proposal-1")).toHaveAttribute("data-state","waiting");
  fireEvent.click(screen.getByRole("button",{name:"Refresh assistant"}));
  await waitFor(()=>expect(document.getElementById("proposal-1")).toHaveAttribute("data-state","rejected"));
  expect(screen.getByRole("textbox",{name:"Question"})).toHaveValue("Do not send this");
});

it("checks a lost question on return and retries the original turn only on request",async()=>{
  const client=createAssistantFixture("conversation",{pace:0,fault:"question-lost"});
  const send=vi.spyOn(client,"send");
  const mount=(actor:string)=>render(<Owner assistant={client} actor={actor}/>);
  mount("one");
  fireEvent.change(await screen.findByRole("textbox",{name:"Question"}),{target:{value:"Check availability"}});
  fireEvent.click(screen.getByRole("button",{name:"Send"}));
  await screen.findByRole("button",{name:"Send again"},{timeout:5000});
  cleanup();
  mount("two");
  expect(await screen.findByRole("textbox",{name:"Question"})).toHaveValue("");
  expect(screen.queryByRole("button",{name:"Send again"})).toBeNull();
  cleanup();
  mount("one");
  const retry=await screen.findByRole("button",{name:"Send again"});
  expect(send).toHaveBeenCalledTimes(1);
  fireEvent.click(retry);
  await screen.findByRole("textbox",{name:"Question"},{timeout:5000});
  expect(send).toHaveBeenCalledTimes(2);
  expect(send.mock.calls[1]?.[1]).toEqual(send.mock.calls[0]?.[1]);
},15000);

it("reconciles an accepted turn after a lost response without offering a second send",async()=>{
  const client=createAssistantFixture("conversation",{pace:0});
  const dispatch=client.send;
  const send=vi.spyOn(client,"send").mockImplementationOnce(async(t,q)=>{
    await dispatch(t,q);
    throw new AssistantError('unknown',null,{...q,conversationId:q.conversationId!,turnId:q.turnId!});
  });
  const mount=()=>render(<Owner assistant={client} actor="owner"/>);
  mount();
  fireEvent.change(await screen.findByRole("textbox",{name:"Question"}),{target:{value:"Already arrived"}});
  fireEvent.click(screen.getByRole("button",{name:"Send"}));
  await screen.findByRole("button",{name:"Send again"},{timeout:5000});
  cleanup();
  mount();
  expect(await screen.findByRole("textbox",{name:"Question"})).toHaveValue("");
  expect(screen.getByText("Already arrived")).toBeVisible();
  expect(screen.queryByRole("button",{name:"Send again"})).toBeNull();
  expect(send).toHaveBeenCalledTimes(1);
},10000);

it("clears the retry when older history proves the pending turn arrived",async()=>{
  const client=createAssistantFixture("history",{pace:0});
  const send=vi.spyOn(client,"send");
  const conversationId=(await client.conversations(tenant)).conversations[0]!.id;
  const latest=await client.conversation(tenant,conversationId);
  expect(latest.hasEarlier).toBe(true);
  const earlier=await client.conversation(tenant,conversationId,latest.turns[0]!.number);
  const turn=earlier.turns[0]!;
  sessionStorage.setItem("lumin.assistant.draft:owner:"+tenant+":pending",JSON.stringify({
    conversationId,turnId:turn.id,mode:turn.mode,input:{kind:"message",text:turn.request}
  }));
  render(<Owner assistant={client} actor="owner"/>);
  await screen.findByRole("button",{name:"Send again"});
  fireEvent.click(screen.getByRole("button",{name:"Earlier turns"}));
  const retry=screen.getByRole("button",{name:"Send again"});
  expect(retry).toBeDisabled();
  fireEvent.click(retry);
  expect(send).not.toHaveBeenCalled();
  await screen.findByRole("textbox",{name:"Question"});
  expect(screen.queryByRole("button",{name:"Send again"})).toBeNull();
  expect(sessionStorage.getItem("lumin.assistant.draft:owner:"+tenant+":pending")).toBeNull();
  expect(send).not.toHaveBeenCalled();
});
