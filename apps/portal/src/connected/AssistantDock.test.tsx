import {act,cleanup,fireEvent,render,screen,waitFor,within} from '@testing-library/react';
import {Link,MemoryRouter,Route,Routes} from 'react-router-dom';
import {afterEach,expect,it,vi} from 'vitest';
import {AssistantError,type AssistantClient} from '@lumin/runtime-client';
import {createAssistantFixture,FIXTURE_TENANT as tenant} from '@lumin/runtime-client/src/assistant-fixture';
import {AssistantDock} from './AssistantDock';
import {clearAssistantDrafts} from './assistant-draft';
import {useAssistantAccess} from './useAssistantAccess';

const service='b0000000-0000-4000-8000-00000000000a';
function Workspace({client,actor,reload}:{client:AssistantClient;actor:string;reload:()=>void}){
  const access=useAssistantAccess(client,tenant,1);
  return <main><nav aria-label="Pages"><Link to="/">Home</Link><Link to={'/services/'+service}>One service</Link><Link to="/media">Pictures</Link><Link to="/operator">Operator</Link></nav>
    <Routes><Route path="/operator" element={<></>}/><Route path="*" element={<p>Some page</p>}/></Routes>
    {access.available&&<AssistantDock key={actor} assistant={client} tenant={tenant} actor={actor} access={access} reloadPage={reload}/>}</main>;
}
function start(client:AssistantClient,{path='/services/'+service,actor='owner'}={}){
  const reload=vi.fn();
  render(<MemoryRouter initialEntries={[path]}><Workspace client={client} actor={actor} reload={reload}/></MemoryRouter>);
  return reload;
}
const open=async()=>{fireEvent.click(await screen.findByRole('button',{name:/^Open Operator AI/}));return screen.findByRole('dialog',{name:'Operator AI'});};
const question=()=>screen.findByRole('textbox',{name:'Question'},{timeout:5000});
const go=(name:string)=>fireEvent.click(within(screen.getByRole('navigation',{name:'Pages'})).getByRole('link',{name}));
afterEach(()=>{cleanup();sessionStorage.clear();vi.restoreAllMocks();});

it('handles Escape on opening and on reopening before the first animation frame',async()=>{
  start(createAssistantFixture('new-business',{pace:0}));
  const launcher=()=>screen.getByRole('button',{name:/^Open Operator AI/});
  await screen.findByRole('button',{name:/^Open Operator AI/});
  const frames=vi.spyOn(window,'requestAnimationFrame').mockImplementation(()=>1);
  const toggle=()=>{
    launcher().focus();
    fireEvent.click(launcher());
    expect(screen.getByRole('dialog',{name:'Operator AI'}).contains(document.activeElement)).toBe(true);
    fireEvent.keyDown(document.activeElement!,{key:'Escape'});
    expect(screen.queryByRole('dialog',{name:'Operator AI'})).toBeNull();
    expect(launcher()).toHaveFocus();
  };
  toggle();
  frames.mockRestore();
  await open();
  await question();
  fireEvent.click(screen.getByRole('button',{name:'Close Operator AI'}));
  vi.spyOn(window,'requestAnimationFrame').mockImplementation(()=>1);
  toggle();
});

it('asks the server for nothing until the owner opens it',async()=>{
  const client=createAssistantFixture('set-up',{pace:0}),read=vi.spyOn(client,'conversations'),here=vi.spyOn(client,'capabilities');
  start(client);
  expect(await screen.findByRole('button',{name:/^Open Operator AI, \d+ proposals? waits? for your decision$/})).toBeVisible();
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(read).not.toHaveBeenCalled();
  await open();
  await question();
  expect(read).toHaveBeenCalledTimes(1);
  expect(here).toHaveBeenCalledTimes(1);
});

it('sends the page and the open record with a question, and nothing about it when the owner says so',async()=>{
  const client=createAssistantFixture('new-business',{pace:0}),send=vi.spyOn(client,'send');
  start(client);
  await open();
  const field=await question();
  expect(await screen.findByText(/Knows this page:/)).toHaveTextContent('Knows this page: Services, the open service');
  fireEvent.change(field,{target:{value:'What does this cost?'}});
  fireEvent.click(screen.getByRole('button',{name:'Send'}));
  expect(send.mock.calls[0]?.[1]).toMatchObject({mode:'explain',place:{domain:'services',record:{type:'service',id:service}}});
  const next=await question();
  fireEvent.click(screen.getByRole('button',{name:'Leave out'}));
  expect(screen.getByText(/Does not know this page/)).toBeVisible();
  fireEvent.change(next,{target:{value:'And in general?'}});
  fireEvent.click(screen.getByRole('button',{name:'Send'}));
  expect(send.mock.calls[1]?.[1]).not.toHaveProperty('place');
  // Leaving out one page says nothing about the next one.
  await question();
  go('Pictures');
  expect(await screen.findByText(/Knows this page:/)).toHaveTextContent('Knows this page: Pictures of services');
});

it('says nothing about the page to a server that does not know what a page is',async()=>{
  const client=createAssistantFixture('new-business',{pace:0}),send=vi.spyOn(client,'send');
  vi.spyOn(client,'capabilities').mockRejectedValue(new AssistantError('dependency'));
  start(client);
  await open();
  fireEvent.change(await question(),{target:{value:'What does this cost?'}});
  fireEvent.click(screen.getByRole('button',{name:'Send'}));
  expect(send.mock.calls[0]?.[1]).not.toHaveProperty('place');
  expect(screen.queryByText(/this page/)).toBeNull();
});

it('keeps the conversation and unsent words from page to page, closed or open, and as a full page',async()=>{
  const client=createAssistantFixture('conversation',{pace:0}),read=vi.spyOn(client,'conversation');
  start(client);
  await open();
  fireEvent.change(await question(),{target:{value:'Half a thought'}});
  const field=screen.getByRole('textbox',{name:'Question'});
  go('Home');
  expect(screen.getByRole('textbox',{name:'Question'})).toBe(field);
  fireEvent.click(screen.getByRole('button',{name:'Close Operator AI'}));
  expect(screen.queryByRole('dialog')).toBeNull();
  go('One service');
  await open();
  expect(screen.getByRole('textbox',{name:'Question'})).toBe(field);
  // The same field again: nothing was mounted, read or asked a second time.
  fireEvent.click(screen.getByRole('button',{name:'Open full page'}));
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(screen.queryByRole('button',{name:/^Open Operator AI/})).toBeNull();
  expect(screen.getByRole('heading',{level:1,name:'Operator AI'})).toBeVisible();
  expect(within(screen.getByRole('navigation',{name:'Assistant views'})).getByRole('button',{name:'Settings'})).toBeVisible();
  expect(screen.getByRole('textbox',{name:'Question'})).toBe(field);
  expect(field).toHaveValue('Half a thought');
  // Opened from a page, it still knows which one that was.
  expect(screen.getByText(/Knows this page:/)).toHaveTextContent('Services, the open service');
  expect(read).toHaveBeenCalledTimes(1);
  go('Home');go('Operator');
  expect(screen.queryByText(/Knows this page:/)).toBeNull();
});

it('goes on writing while it is closed',async()=>{
  const client=createAssistantFixture('new-business',{pace:4}),stop=vi.spyOn(client,'stop');
  start(client,{path:'/'});
  await open();
  fireEvent.change(await question(),{target:{value:'Set up my business'}});
  fireEvent.click(screen.getByRole('button',{name:'Send'}));
  await screen.findByRole('button',{name:'Stop'});
  fireEvent.click(screen.getByRole('button',{name:'Close Operator AI'}));
  go('Pictures');
  await open();
  await waitFor(()=>expect(screen.getAllByRole('article',{name:/^#\d/}).length).toBeGreaterThan(0),{timeout:8000});
  await question();
  expect(stop).not.toHaveBeenCalled();
},15000);

it('can be used with the keyboard alone',async()=>{
  start(createAssistantFixture('new-business',{pace:0}));
  const panel=await open();
  await waitFor(()=>expect(panel).toContainElement(document.activeElement as HTMLElement));
  await question();
  // The question gets the focus as soon as it can be written.
  await waitFor(()=>expect(screen.getByRole('textbox',{name:'Question'})).toHaveFocus());
  fireEvent.keyDown(document.activeElement!,{key:'Escape'});
  await waitFor(()=>expect(screen.getByRole('button',{name:/^Open Operator AI/})).toHaveFocus());
});

it('offers questions for the open page, and says where only the owner can do something',async()=>{
  const client=createAssistantFixture('new-business',{pace:0}),send=vi.spyOn(client,'send');
  start(client,{path:'/calendar/availability'});
  await open();
  await question();
  fireEvent.click(await screen.findByRole('button',{name:'Close the business for a holiday.'}));
  expect(screen.getByRole('textbox',{name:'Question'})).toHaveValue('Close the business for a holiday.');
  // It is only written into the field, together with the mode it needs.
  expect(screen.getByRole('combobox',{name:'Mode'})).toHaveValue('act');
  expect(send).not.toHaveBeenCalled();
  fireEvent.change(screen.getByRole('textbox',{name:'Question'}),{target:{value:''}});
  fireEvent.click(await screen.findByRole('button',{name:'Why can nobody book tomorrow?'}));
  expect(screen.getByRole('combobox',{name:'Mode'})).toHaveValue('explain');
});


it('shows all no-change document restrictions without dropping test-only payment limits',async()=>{
  const client=createAssistantFixture('new-business',{pace:0});
  start(client,{path:'/settings/documents'});
  await open();
  await question();
  const limits=await screen.findByText(/For simulated payments only/);
  expect(limits).toBeVisible();
  expect(limits).toHaveTextContent('There are no real invoices, contracts or signatures.');
  expect(limits).toHaveTextContent('A booking has a test receipt, none with a deposit or once cancelled.');
  expect(limits).toHaveTextContent('If the booking offers a separate test invoice');
  expect(limits).toHaveTextContent('It never collects money or sends an invoice.');
});

it('says after an approval that the page behind is older, and reads it again only when asked',async()=>{
  const client=createAssistantFixture('set-up',{pace:0}),reload=start(client,{path:'/services'});
  await open();
  const [approve]=await screen.findAllByRole('button',{name:'Approve'});
  fireEvent.click(approve!);
  const sure=screen.queryByRole('button',{name:'Confirm approval'});
  if(sure)fireEvent.click(sure);
  const show=await screen.findByRole('button',{name:'Show the change'});
  expect(show.closest('[role=status]')).toHaveTextContent('What you have typed there and not saved is lost.');
  expect(reload).not.toHaveBeenCalled();
  fireEvent.click(show);
  expect(reload).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole('button',{name:'Show the change'})).toBeNull();
  // The panel and its conversation stay.
  expect(screen.getByRole('dialog',{name:'Operator AI'})).toBeVisible();
});

it('stays open when the connection breaks, and closes when the owner loses access',async()=>{
  const client=createAssistantFixture('new-business',{pace:0}),overview=await client.overview(tenant);
  const read=vi.spyOn(client,'overview').mockResolvedValueOnce(overview).mockRejectedValueOnce(new AssistantError('dependency')).mockRejectedValueOnce(new AssistantError('forbidden'));
  start(client);
  await open();
  fireEvent.change(await question(),{target:{value:'Do not lose this'}});
  fireEvent.click(screen.getByRole('button',{name:'Open full page'}));
  fireEvent.click(screen.getByRole('button',{name:'Refresh assistant'}));
  fireEvent.click(await screen.findByRole('button',{name:'Load again'}));
  await waitFor(()=>expect(read).toHaveBeenCalledTimes(3));
  await waitFor(()=>expect(screen.queryByRole('textbox',{name:'Question'})).toBeNull());
});

it('is found open again after a reload by the same owner only, and by nobody after signing out',async()=>{
  const client=createAssistantFixture('new-business',{pace:0});
  start(client,{actor:'one'});
  await open();
  cleanup();start(client,{actor:'two'});
  expect(await screen.findByRole('button',{name:/^Open Operator AI/})).toBeVisible();
  expect(screen.queryByRole('dialog')).toBeNull();
  cleanup();start(client,{actor:'one'});
  expect(await screen.findByRole('dialog',{name:'Operator AI'})).toBeVisible();
  act(()=>clearAssistantDrafts('one'));
  cleanup();start(client,{actor:'one'});
  expect(await screen.findByRole('button',{name:/^Open Operator AI/})).toBeVisible();
});

it('keeps the focus when the button that was pressed is gone, so that Escape still closes it',async()=>{
  const client=createAssistantFixture('set-up',{pace:0});
  start(client);
  const root=await open();
  const all=await within(root).findByRole('button',{name:'Approve all'},{timeout:5000});
  all.focus();
  fireEvent.click(all);
  await waitFor(()=>expect(within(root).queryByRole('button',{name:'Approve all'})).toBeNull(),{timeout:5000});
  await waitFor(()=>expect(root).toHaveFocus());
  fireEvent.keyDown(document.activeElement!,{key:'Escape'});
  expect(screen.queryByRole('dialog')).toBeNull();
});
