import {afterAll,afterEach,beforeAll,expect,it,vi} from 'vitest';
import {cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react';
import {AppearanceEditor,readJourneyDesign,useJourneyAppearance} from './JourneyAppearanceEditor';

// jsdom 25 supports FileReader but omits Blob.arrayBuffer().
const original=Object.getOwnPropertyDescriptor(Blob.prototype,'arrayBuffer');
beforeAll(()=>{
  if(!original)Object.defineProperty(Blob.prototype,'arrayBuffer',{configurable:true,value:function(this:Blob){
    return new Promise<ArrayBuffer>((resolve,reject)=>{
      const reader=new FileReader();
      reader.onload=()=>resolve(reader.result as ArrayBuffer);
      reader.onerror=()=>reject(reader.error);
      reader.readAsArrayBuffer(this);
    });
  }});
});
afterAll(()=>{if(!original)Reflect.deleteProperty(Blob.prototype,'arrayBuffer');});
afterEach(()=>{cleanup();vi.useRealTimers();vi.restoreAllMocks();vi.unstubAllGlobals();});

const base={calendar:'month',photos:[]};
const upload=(data:unknown)=>new File([JSON.stringify(data)],'design.json',{type:'application/json'});
const webp=(text:string)=>'data:image/webp;base64,'+btoa('RIFF0000WEBP'+text);
const photo={src:webp('original'),alt:'Cove: "Sunset" & <sea>'};
const normalized=webp('resized');

function browserImages(){
  const close=vi.fn();
  const decode=vi.fn(async()=>({width:320,height:200,close}));
  vi.stubGlobal('createImageBitmap',decode);
  const drawImage=vi.fn();
  vi.spyOn(HTMLCanvasElement.prototype,'getContext').mockReturnValue({fillRect:vi.fn(),drawImage} as unknown as CanvasRenderingContext2D);
  vi.spyOn(HTMLCanvasElement.prototype,'toDataURL').mockReturnValue(normalized);
  return {close,decode,drawImage};
}

it('rejects invalid files, oversize input, duplicate keys, foreign data and malformed photos before decoding',async()=>{
  const {decode}=browserImages();
  const fetch=vi.fn();
  vi.stubGlobal('fetch',fetch);
  for(const file of [
    new File([],'empty.json'),new File([new Uint8Array(1_300_001)],'big.json'),
    new File([JSON.stringify(base)],'wrong.html'),new File(['{'],'broken.json'),
    new File(['{"calendar":"native","calendar":"month","photos":[]}'],'twice.json'),
    upload({...base,tenantId:'other'}),upload({...base,calendar:'custom'}),
    upload({...base,photos:[{...photo,url:'extra'}]}),upload({...base,photos:[photo,photo]}),
    upload({...base,photos:Array.from({length:5},(_,i)=>({...photo,src:webp(String(i))}))}),
    upload({...base,photos:[{...photo,alt:'x'.repeat(161)}]}),
    upload({...base,photos:[{...photo,src:'https://example.invalid/image.jpg'}]}),
    upload({...base,photos:[{...photo,src:'data:image/jpeg;base64,'+btoa('unrelated data')}]}),
  ])await expect(readJourneyDesign(file)).rejects.toThrow(/Choose a/);
  expect(decode).not.toHaveBeenCalled();
  expect(fetch).not.toHaveBeenCalled();
});

it('decodes and resizes the image, rejecting unreadable images and duplicates after normalization',async()=>{
  const {close,decode,drawImage}=browserImages();
  const single=upload({...base,photos:[photo]});
  await expect(readJourneyDesign(single)).resolves.toEqual({...base,photos:[{...photo,src:normalized}]});
  expect(drawImage).toHaveBeenCalledOnce();
  expect(close).toHaveBeenCalledOnce();
  decode.mockRejectedValueOnce(new Error('decoder failure'));
  await expect(readJourneyDesign(single)).rejects.toThrow(/current design was kept/);
  await expect(readJourneyDesign(upload({...base,photos:[photo,{...photo,src:webp('alternate')}]}))).rejects.toThrow(/current design was kept/);
  expect(close).toHaveBeenCalledTimes(3);
});

function Editor({demo}:{demo:boolean}){
  return <AppearanceEditor name="Private business" demo={demo} model={useJourneyAppearance(demo?'demo':'connected')}/>;
}

it.each([true,false])('reviews, undoes and applies before allowing a clean export (demo=%s)',async demo=>{
  browserImages();
  render(<Editor demo={demo}/>);
  if(!demo)fireEvent.click(screen.getByText('Photos & calendar'));
  const input=screen.getByLabelText('Import design JSON');
  const download=screen.getByRole('button',{name:'Download design JSON'});
  const apply=screen.getByRole('button',{name:'Apply design'});
  const choose=(data:unknown)=>fireEvent.change(input,{target:{files:[upload(data)]}});
  await waitFor(()=>expect(input).toBeEnabled());
  choose({...base,other:'private info'});
  expect(await screen.findByRole('alert')).toHaveTextContent(/current design was kept/);
  expect(apply).toBeDisabled();
  expect(document.body).not.toHaveTextContent('private info');
  choose(base);
  await screen.findByText(/Design imported for review/);
  expect(screen.queryByRole('alert')).toBeNull();
  expect(screen.getByText('Month').closest('button')).toHaveAttribute('aria-pressed','true');
  expect(input).toBeDisabled();
  expect(download).toBeDisabled();
  fireEvent.click(screen.getByRole('button',{name:'Undo changes'}));
  expect(screen.getByText('Date field').closest('button')).toHaveAttribute('aria-pressed','true');
  choose({...base,photos:[photo]});
  await screen.findByText(/Design imported for review/);
  expect(screen.getByLabelText('Photo 1 description')).toHaveValue(photo.alt);
  fireEvent.click(apply);
  await waitFor(()=>expect(download).toBeEnabled());
  expect(apply).toBeDisabled();
  const createObjectURL=vi.fn((_blob:Blob)=>'blob:design');
  const revokeObjectURL=vi.fn();
  vi.stubGlobal('URL',{createObjectURL,revokeObjectURL});
  const click=vi.spyOn(HTMLAnchorElement.prototype,'click').mockImplementation(function(this:HTMLAnchorElement){
    expect(this.download).toBe('booking-lumin-design.json');
  });
  vi.useFakeTimers();
  fireEvent.click(download);
  expect(click).toHaveBeenCalledOnce();
  vi.advanceTimersByTime(2000);
  vi.useRealTimers();
  expect(revokeObjectURL).toHaveBeenCalledWith('blob:design');
  const exported=createObjectURL.mock.calls[0]![0];
  const json=new TextDecoder().decode(await exported.arrayBuffer());
  expect(json).not.toContain('<sea>');
  expect(JSON.parse(json)).toEqual({...base,photos:[{...photo,src:normalized}]});
  createObjectURL.mockImplementationOnce(()=>{throw new Error('blocked');});
  fireEvent.click(download);
  expect(screen.getByRole('alert')).toHaveTextContent(/Unable to prepare/);
  expect(download).toBeEnabled();
});

