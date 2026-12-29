import {afterEach,expect,it,vi} from 'vitest';
import {cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react';
import {MemoryRouter} from 'react-router-dom';
import {type RuntimeClient,SettingsError} from '@lumin/runtime-client';
import {V5Logo} from './V5Logo';

const tenantId='81000000-0000-4000-8000-000000000002';
const id='81000000-0000-4000-8000-000000000010';
const otherId='81000000-0000-4000-8000-000000000011';
const contentBase64='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const image={assetId:id,tenantId,contentBase64,mimeType:'image/png'};
const asset={id,tenantId,bytes:atob(contentBase64).length,mimeType:'image/png',altText:'Storefront'};
function fixture(){
  const media=vi.fn(async()=>({tenantId,assets:[asset]}));
  const mediaContent=vi.fn(async(_tenant:string,_id:string)=>image);
  const saveMedia=vi.fn();
  const authContextRevision=vi.fn(()=>1);
  const onSelect=vi.fn(),onResolve=vi.fn(),close=vi.fn();
  const client={settings:{media,mediaContent,saveMedia},authContextRevision} as unknown as RuntimeClient;
  const page=(open=true,selected?:string,tenant=tenantId)=><MemoryRouter>
    <V5Logo client={client} tenantId={tenant} id={selected} onSelect={onSelect} onResolve={onResolve} open={open} close={close}/>
  </MemoryRouter>;
  return {media,mediaContent,saveMedia,authContextRevision,onSelect,onResolve,close,page};
}
afterEach(()=>{cleanup();vi.restoreAllMocks();});

it('selects a scoped private asset without writing to the media library or browser storage',async()=>{
  const {page,media,mediaContent,saveMedia,onSelect,onResolve,close}=fixture();
  const writes=vi.spyOn(Storage.prototype,'setItem');
  const view=render(page(false));
  expect(media).not.toHaveBeenCalled();
  view.rerender(page());
  const logo=await screen.findByRole('button',{name:'Storefront'});
  expect(screen.getByRole('link',{name:/Upload in Media/})).toHaveAttribute('href','/media');
  expect(screen.getByText(/owner preview only/)).toBeVisible();
  expect(document.body.textContent).not.toContain(id);
  fireEvent.click(logo);
  expect(onSelect).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button',{name:'Use selected logo'}));
  expect(onSelect).toHaveBeenCalledWith(id);expect(close).toHaveBeenCalledOnce();
  view.rerender(page(false,id));
  await waitFor(()=>expect(onResolve).toHaveBeenCalledWith({id,name:'Storefront',src:'data:image/png;base64,'+contentBase64}));
  expect(mediaContent).toHaveBeenCalledWith(tenantId,id);
  expect(saveMedia).not.toHaveBeenCalled();expect(writes).not.toHaveBeenCalled();
});
it('rejects another business and mismatched private content before presenting a logo',async()=>{
  const {page,media,mediaContent,onResolve}=fixture();
  media.mockResolvedValueOnce({tenantId,assets:[{...asset,tenantId:otherId}]});
  render(page(true,id));
  await screen.findByRole('alert');
  expect(mediaContent).not.toHaveBeenCalled();
  mediaContent.mockResolvedValueOnce({...image,assetId:otherId});
  fireEvent.click(screen.getByText('Reload library'));
  await waitFor(()=>expect(mediaContent).toHaveBeenCalledTimes(1));
  expect(await screen.findByRole('alert')).toHaveTextContent('access changed');
  expect(onResolve).not.toHaveBeenCalledWith(expect.objectContaining({id}));
  expect(screen.getByText('Use selected logo')).toBeDisabled();
});
it('drops invalid content and clears earlier thumbnails if a later read loses authorization',async()=>{
  const {page,media,mediaContent}=fixture();
  mediaContent.mockResolvedValueOnce({...image,contentBase64:'PHN2Zy8+'});
  render(page());
  expect(await screen.findByText(/No usable images/)).toBeVisible();
  media.mockResolvedValueOnce({tenantId,assets:[asset,{...asset,id:otherId}]});
  mediaContent.mockResolvedValueOnce(image).mockRejectedValueOnce(new SettingsError('session'));
  fireEvent.click(screen.getByText('Reload library'));
  await screen.findByRole('alert');
  expect(screen.queryByText('Storefront')).toBeNull();
});
it('ignores a previously authorized read after changing accounts',async()=>{
  const {page,media,mediaContent,onResolve}=fixture();
  let release!:(img:typeof image)=>void;
  const pending=new Promise<typeof image>(resolve=>{release=resolve;});
  mediaContent.mockReturnValueOnce(pending);
  const view=render(page(true,id));
  await waitFor(()=>expect(mediaContent).toHaveBeenCalledOnce());
  media.mockResolvedValueOnce({tenantId:otherId,assets:[]});
  view.rerender(page(true,undefined,otherId));
  release(image);
  await screen.findByText(/No usable images/);
  expect(onResolve).not.toHaveBeenCalledWith(expect.objectContaining({id}));
  expect(screen.queryByText('Storefront')).toBeNull();
});
