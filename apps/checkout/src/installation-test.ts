import {WebsiteSession} from '@lumin/workflow';
import {JourneyAppearance} from '@lumin/flow-ui/src/JourneyPresentation';
import {stagingModule,testWebsiteEnabled,testWebsiteOrigin} from './installation-test-gate';

type Widget=Pick<typeof import('./journey-embed'),'mount'|'mountBooking'>;
const loadWidget=():Promise<Widget>=>import(/* @vite-ignore */ stagingModule);

// Exercise the real cross-origin installation. No host URL, script, credentials,
// booking inputs or payment actions are accepted from the page address.
export function bindTestWebsite(page:Document,url:URL,load=loadWidget){
  const site=WebsiteSession.shape.siteId.safeParse(url.hash.slice(1));
  if(url.origin!==testWebsiteOrigin||url.username||url.password||url.search||!site.success)return;
  const status=page.getElementById('status')!;
  const target=page.getElementById('installation')!;
  const design=page.getElementById('design') as HTMLInputElement;
  const preview=page.getElementById('preview') as HTMLButtonElement;
  const book=page.getElementById('book') as HTMLButtonElement;
  page.getElementById('tools')!.hidden=false;
  status.textContent='Site ID · '+site.data;
  preview.onclick=async()=>{
    if(preview.disabled)return;
    design.disabled=preview.disabled=true;
    status.textContent='Loading the staging preview…';
    let timeout:number|undefined;
    try{
      let appearance:JourneyAppearance|undefined;
      const file=design.files?.[0];
      if(file){
        if(!file.size||file.size>1_300_000)throw Error();
        appearance=JourneyAppearance.parse(JSON.parse(await file.text()));
      }
      const widget=await Promise.race([load(),new Promise<never>((_,reject)=>{
        timeout=window.setTimeout(reject,12000);
      })]);
      status.textContent='Check the preview below. Test booking requires approval for this exact site.';
      widget.mount(target,site.data,appearance,version=>{
        if(!WebsiteSession.shape.versionId.safeParse(version).success)return;
        status.textContent='Verified preview · '+version+'. Refresh website status in the owner portal before opening test booking.';
        book.disabled=false;
        book.onclick=()=>{
          if(book.disabled)return;
          book.disabled=true;
          status.textContent='Staging test booking · '+version;
          widget.mountBooking(target,site.data,appearance,version);
        };
      });
    }catch{
      design.disabled=preview.disabled=false;
      status.textContent='Could not load the preview. Check the design file and website permissions, then retry.';
    }finally{window.clearTimeout(timeout);}
  };
}

if(testWebsiteEnabled({
  VITE_TEST_WEBSITE_ORIGIN:import.meta.env.VITE_TEST_WEBSITE_ORIGIN,
  VITE_RUNTIME_ENV:import.meta.env.VITE_RUNTIME_ENV,
  VITE_RUNTIME_MODE:import.meta.env.VITE_RUNTIME_MODE,
  VITE_WEBSITE_ADAPTATION_STAGING:import.meta.env.VITE_WEBSITE_ADAPTATION_STAGING,
  VITE_CUSTOMER_RUNTIME_STAGING:import.meta.env.VITE_CUSTOMER_RUNTIME_STAGING,
  VITE_FLOW_API_URL:import.meta.env.VITE_FLOW_API_URL,
})&&window.top===window&&document.getElementById('installation')){
  bindTestWebsite(document,new URL(window.location.href));
  window.addEventListener('hashchange',()=>window.location.reload());
}
