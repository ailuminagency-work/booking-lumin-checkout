import {cleanup,fireEvent,render,renderHook,screen,waitFor,within} from "@testing-library/react";
import {MemoryRouter} from "react-router-dom";
import {afterEach,expect,it,vi} from "vitest";
import {createAssistantFixture,FIXTURE_TENANT as tenant} from "@lumin/runtime-client/src/assistant-fixture";
import {AssistantPictures,type PictureLibrary} from "./AssistantDestinations";
import {ConnectedAssistant} from "./ConnectedAssistant";
import * as photos from "./JourneyAppearanceEditor";
import {useAssistantAccess} from "./useAssistantAccess";
import {AssistantError,type AssistantClient} from "@lumin/runtime-client";

function Owner({assistant,actor}:{assistant:AssistantClient;actor:string}){
  const access=useAssistantAccess(assistant,tenant,1);
  return <MemoryRouter>{access.available&&<ConnectedAssistant key={actor} actor={actor} assistant={assistant} tenant={tenant} access={access}/>}</MemoryRouter>;
}
afterEach(()=>{cleanup();sessionStorage.clear();vi.restoreAllMocks();});

it("requires a current owner overview before offering the assistant",async()=>{
  const client=createAssistantFixture("new-business",{pace:0});
  const overview=await client.overview(tenant);
  const request=vi.spyOn(client,"overview")
    .mockRejectedValueOnce(new AssistantError("dependency"))
    .mockRejectedValueOnce(new AssistantError("forbidden"))
    .mockResolvedValueOnce({...overview,tenantId:crypto.randomUUID()})
    .mockResolvedValueOnce(overview);
  const {result,rerender}=renderHook((revision:number)=>useAssistantAccess(client,tenant,revision),{initialProps:1});
  for(let revision=1;revision<=4;revision++){
    rerender(revision);
    expect(result.current.available).toBe(false);
    await waitFor(()=>expect(result.current.loading).toBe(false));
    expect(result.current.available).toBe(revision===4);
    if(revision!==4)expect(result.current.data).toBeUndefined();
  }
  expect(request).toHaveBeenCalledTimes(4);
});

it("keeps reviewed service text separate from owner instructions, then sends explicitly without approval",async()=>{
  const client=createAssistantFixture("new-business",{pace:0});
  const send=vi.spyOn(client,"send"),decide=vi.spyOn(client,"decide");
  render(<Owner assistant={client} actor="owner"/>);
  const question=await screen.findByRole("textbox",{name:"Question"});
  fireEvent.change(question,{target:{value:"Propose these packages"}});
  expect(screen.queryByLabelText(/^Service list/)).toBeNull();
  fireEvent.change(screen.getByLabelText("Mode"),{target:{value:"act"}});
  fireEvent.click(screen.getByText("Add service or package details from a file"));
  fireEvent.change(screen.getByLabelText(/^Service list/),{target:{files:[
    new File(["Full detail,120,149\r\nWash,45,65"],"private-name.csv")
  ]}});
  expect(await screen.findByLabelText("Text to add")).toHaveValue("Full detail,120,149\nWash,45,65");
  expect(question).toHaveValue("Propose these packages");
  fireEvent.change(question,{target:{value:"Propose both packages"}});
  fireEvent.click(screen.getByRole("button",{name:"Add reviewed text to question"}));
  const text="Propose both packages";
  expect(question).toHaveValue(text);
  expect(send).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button",{name:"Send"}));
  expect(send.mock.calls[0]?.[1]).toMatchObject({mode:"act",input:{kind:"message",text},catalogSource:{kind:"text",text:"Full detail,120,149\nWash,45,65"}});
  await screen.findByRole("textbox",{name:"Question"},{timeout:5000});
  expect(send).toHaveBeenCalledTimes(1);
  expect(decide).not.toHaveBeenCalled();
},10000);

it("reviews a prepared photo before dispatch and keeps uncertain file contents out of browser recovery",async()=>{
  const client=createAssistantFixture("new-business",{pace:0});
  const src="data:image/jpeg;base64,/9j/2Q==";
  vi.spyOn(photos,"preparePhoto").mockResolvedValue({src,alt:""});
  const send=vi.spyOn(client,"send").mockImplementationOnce(async(_,q)=>{
    throw new AssistantError("unknown",null,{...q,conversationId:q.conversationId!,turnId:q.turnId!});
  });
  const decide=vi.spyOn(client,"decide");
  const mount=()=>render(<Owner assistant={client} actor="owner"/>);
  mount();
  fireEvent.change(await screen.findByLabelText("Question"),{target:{value:"Suggest these prices"}});
  fireEvent.change(screen.getByLabelText("Mode"),{target:{value:"act"}});
  fireEvent.click(screen.getByText("Add service or package details from a file"));
  fireEvent.change(screen.getByLabelText(/^Service image/),{target:{files:[new File(["menu"],"private-name.png",{type:"image/png"})]}});
  expect(await screen.findByAltText("Service list preview")).toHaveAttribute("src",src);
  expect(screen.getByRole("button",{name:"Send"})).toBeDisabled();
  fireEvent.click(screen.getByRole("button",{name:"Add reviewed image to question"}));
  expect(send).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button",{name:"Send"}));
  await screen.findByRole("button",{name:"Send again"});
  expect(send.mock.calls[0]?.[1]).toMatchObject({catalogSource:{kind:"image",src}});
  const recovery=sessionStorage.getItem("lumin.assistant.draft:owner:"+tenant+":pending")!;
  expect(recovery).not.toContain(src);
  expect(JSON.parse(recovery)).toMatchObject({requiresFile:true,turnId:send.mock.calls[0]?.[1].turnId});
  cleanup();mount();
  await screen.findByText(/file was not saved/);
  expect(screen.queryByRole("button",{name:"Send again"})).toBeNull();
  expect(send).toHaveBeenCalledTimes(1);
  expect(decide).not.toHaveBeenCalled();
});

it("rejects incompatible or oversized material and keeps previews out of the recoverable draft",async()=>{
  const client=createAssistantFixture("new-business",{pace:0});
  const send=vi.spyOn(client,"send");
  render(<Owner assistant={client} actor="owner"/>);
  const question=await screen.findByRole("textbox",{name:"Question"});
  fireEvent.change(question,{target:{value:"Services"}});
  fireEvent.change(screen.getByLabelText("Mode"),{target:{value:"act"}});
  fireEvent.click(screen.getByText("Add service or package details from a file"));
  const select=(file:File)=>fireEvent.change(screen.getByLabelText(/^Service list/),{target:{files:[file]}});
  for(const file of [new File(["abc"],"wrong.pdf"),new File([new Uint8Array([0xff])],"bytes.txt"),new File(["a\0b"],"binary.md")]){
    select(file);
    expect(await screen.findByRole("alert")).toHaveTextContent(/UTF-8/);
    expect(screen.queryByLabelText("Text to add")).toBeNull();
  }
  select(new File(["x".repeat(4000)],"large.txt"));
  expect(await screen.findByRole("alert")).toHaveTextContent(/4000 characters in total/);
  expect(screen.getByRole("button",{name:"Add reviewed text to question"})).toBeDisabled();
  fireEvent.click(screen.getByRole("button",{name:"Discard file"}));
  select(new File(["<script>Unreviewed</script>"],"catalog.md"));
  expect(await screen.findByLabelText("Text to add")).toHaveValue("<script>Unreviewed</script>");
  expect(document.querySelector("script")).toBeNull();
  expect(sessionStorage.getItem("lumin.assistant.draft:owner:"+tenant)).toBe("Services");
  expect(question).toHaveValue("Services");
  expect(send).not.toHaveBeenCalled();
});

it("saves a new picture in the Media library, never in the question, and only with a description",async()=>{
  const client=createAssistantFixture("new-business",{pace:0}),send=vi.spyOn(client,"send"),src="data:image/webp;base64,UklGRg==";
  const add=vi.fn<PictureLibrary["add"]>().mockRejectedValueOnce(new Error("The media change could not be verified. Reload and check the library.")).mockResolvedValue(undefined);
  vi.spyOn(photos,"preparePhoto").mockResolvedValue({src,alt:""});
  const page=(library?:PictureLibrary)=><AssistantPictures.Provider value={library}><Owner assistant={client} actor="owner"/></AssistantPictures.Provider>;
  const {rerender}=render(page({open:vi.fn(),add}));
  const question=await screen.findByRole("textbox",{name:"Question"});
  expect(screen.queryByText("Add a picture for a service")).toBeNull();
  fireEvent.change(screen.getByLabelText("Mode"),{target:{value:"act"}});
  fireEvent.click(screen.getByText("Add a picture for a service"));
  fireEvent.change(screen.getByLabelText(/^Picture for the Media library/),{target:{files:[new File(["boat"],"IMG_4711.png",{type:"image/png"})]}});
  expect(await screen.findByRole("img",{name:"Picture to save"})).toHaveAttribute("src",src);
  const store=screen.getByRole("button",{name:"Save to Media library"});
  expect(store).toBeDisabled();
  fireEvent.change(screen.getByLabelText("What it shows"),{target:{value:" Boat at sunset "}});
  fireEvent.click(store);
  // Nobody knows whether it arrived, so the picture stays and nothing is said to be saved.
  expect(await screen.findByRole("alert")).toHaveTextContent("could not be verified");
  expect(question).toHaveValue("");
  fireEvent.click(screen.getByRole("button",{name:"Save to Media library"}));
  expect(await screen.findByText(/Saved in your Media library/)).toBeVisible();
  expect(add.mock.calls).toEqual([[src,"Boat at sunset"],[src,"Boat at sunset"]]);
  expect(question).toHaveValue('Use "Boat at sunset" as the cover of ');
  expect(question).toHaveFocus();
  expect(screen.queryByRole("img",{name:"Picture to save"})).toBeNull();
  fireEvent.click(screen.getByRole("button",{name:"Send"}));
  await waitFor(()=>expect(send).toHaveBeenCalledTimes(1));
  expect(send.mock.calls[0]![1]).not.toHaveProperty("catalogSource");
  expect(JSON.stringify(send.mock.calls)).not.toContain("UklGRg");
  rerender(page());
  expect(screen.queryByText("Add a picture for a service")).toBeNull();
},10000);

it("hides file preparation when model answers are scripted or the catalog is read only",async()=>{
  const client=createAssistantFixture("new-business",{pace:0}),data=await client.overview(tenant);
  vi.spyOn(client,"overview").mockResolvedValueOnce({...data,connections:{...data.connections,model:"simulated"}})
    .mockResolvedValueOnce({...data,capabilities:data.capabilities.map(c=>({...c,change:false}))});
  for(const actor of ["simulation","read-only"]){
    render(<Owner assistant={client} actor={actor}/>);
    fireEvent.change(await screen.findByLabelText("Mode"),{target:{value:"act"}});
    expect(screen.queryByLabelText(/^Service list/)).toBeNull();
    expect(screen.queryByLabelText(/^Service image/)).toBeNull();
    cleanup();
  }
});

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

it("shows the steps while it answers, folds them up below the answer, and tells both to a screen reader",async()=>{
  const client=createAssistantFixture("new-business",{pace:2}),send=vi.spyOn(client,"send");
  render(<Owner assistant={client} actor="owner"/>);
  const field=await screen.findByRole("textbox",{name:"Question"}),told=document.querySelector('p[aria-live="polite"]')!,heard=new Set<string>(),seen=new Set<string>();
  expect(told).toBeEmptyDOMElement();
  const watch=new MutationObserver(()=>{
    heard.add(told.textContent!);
    for(const step of document.querySelectorAll("article > .assistant-steps li"))seen.add(step.getAttribute("data-state")+": "+step.textContent);
  });
  watch.observe(document.body,{childList:true,subtree:true,characterData:true,attributes:true});
  fireEvent.change(field,{target:{value:"Set up my business"}});
  fireEvent.click(screen.getByRole("button",{name:"Send"}));
  await screen.findByRole("textbox",{name:"Question"},{timeout:8000});
  watch.disconnect();
  const {activities}=(await send.mock.results[0]!.value).turn,labels=activities.map(({label}:{label:string})=>label);
  expect(activities.length).toBeGreaterThan(3);
  expect([...seen]).toContain("running: "+labels[0]+" (now)");
  expect([...heard]).toEqual(expect.arrayContaining(["The assistant answers …",labels[0]+" …"]));
  const waiting=document.querySelectorAll(".assistant-proposal[data-state=waiting]").length;
  expect(told).toHaveTextContent("The answer is there. "+waiting+" proposals wait for your decision.");
  // Folded up now, and complete.
  const work=screen.getByText(activities.length+" steps").closest("details")!;
  expect(work).not.toHaveAttribute("open");
  expect([...work.querySelectorAll("li")].map(step=>step.textContent)).toEqual(labels.map((label:string)=>label+" (done)"));
  expect(document.querySelector("article > .assistant-steps")).toBeNull();
  // Who only opens a conversation again is not told that an answer has arrived.
  cleanup();
  render(<Owner assistant={client} actor="owner"/>);
  await screen.findByText(activities.length+" steps");
  expect(document.querySelector('p[aria-live="polite"]')).toBeEmptyDOMElement();
},15000);

it("says that it is loading instead of showing an empty panel",async()=>{
  const client=createAssistantFixture("conversation",{pace:0}),list=await client.conversations(tenant);
  let arrive!:(value:typeof list)=>void;
  vi.spyOn(client,"conversations").mockReturnValueOnce(new Promise(resolve=>{arrive=resolve;}));
  function Beside(){const access=useAssistantAccess(client,tenant,1);return <MemoryRouter><ConnectedAssistant compact actor="owner" assistant={client} tenant={tenant} access={access}/></MemoryRouter>;}
  render(<Beside/>);
  expect(screen.getByRole("status")).toHaveTextContent("Loading …");
  expect(await screen.findByText("Loading the conversation …")).toBeVisible();
  arrive(list);
  await screen.findByRole("textbox",{name:"Question"});
  expect(screen.queryByText(/^Loading/)).toBeNull();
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

it("keeps the approved tour ID in the service and arrangement links after a fresh conversation read",async()=>{
  const client=createAssistantFixture("set-up",{pace:0}),decide=vi.spyOn(client,"decide");
  const open=()=>render(<Owner assistant={client} actor="owner"/>);
  open();
  const approve=await screen.findByRole("button",{name:"Approve all"});
  expect(decide).not.toHaveBeenCalled();
  expect(screen.queryByRole("link",{name:/Arrange booking journey/})).toBeNull();
  fireEvent.click(approve);
  await screen.findByRole("link",{name:"Arrange booking journey for Sunset tour"});
  const history=await client.proposals(tenant,{waiting:false});
  const saved=history.proposals.flatMap(p=>p.receipt?.objects??[]);
  const services=saved.filter(item=>item.type==="service");
  expect(services).toHaveLength(1);
  const id=services[0]!.id;
  expect(saved.find(item=>item.type==="booking_form")?.id).toBe(id);
  cleanup();open();
  expect(await screen.findByRole("link",{name:"Service · Sunset tour"})).toHaveAttribute("href","/services/"+id);
  expect(screen.getByRole("link",{name:"Arrange booking journey for Sunset tour"})).toHaveAttribute("href","/booking-journey?service="+id+"&view=arrange");
  expect(decide.mock.calls.map(([,card,action])=>[history.proposals.find(p=>p.id===card.id&&p.digest===card.digest)?.number,action])).toEqual([1,2,3,4,5,6].map(n=>[n,"approve"]));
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
