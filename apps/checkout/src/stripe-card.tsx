import {useEffect,useRef,useState} from 'react';

// Only the hosted Stripe Element can collect a card. The app receives its
// completeness flag and passes the opaque Element directly back to Stripe.
type Card={
  mount:(node:HTMLElement)=>void;
  destroy:()=>void;
  on:(name:'ready'|'change'|'loaderror',listen:(event:{complete?:boolean;error?:unknown})=>void)=>void;
};
type StripeClient={
  elements:()=>{create:(name:'card',options:object)=>Card};
  confirmCardPayment:(token:string,input?:{payment_method:{card:Card}})=>Promise<unknown>;
};
type StripeFactory=(publicKey:string,options:{stripeAccount:string})=>StripeClient;
type Confirm=(clientToken:string)=>Promise<unknown>;
const src='https://js.stripe.com/clover/stripe.js';
let loading:Promise<StripeFactory>|undefined;
function loadStripe(){
  if(loading)return loading;
  loading=new Promise<StripeFactory>((resolve,reject)=>{
    const globalStripe=()=> (window as Window & {Stripe?:StripeFactory}).Stripe;
    const existing=Array.from(document.scripts).find(node=>node.src===src);
    const script=existing??document.createElement('script');
    const timer=window.setTimeout(unavailable,12000);
    function clean(){
      window.clearTimeout(timer);
      script.removeEventListener('load',loaded);
      script.removeEventListener('error',unavailable);
    }
    function unavailable(){
      clean();
      if(!existing)script.remove();
      reject(new Error('STRIPE_UNAVAILABLE'));
    }
    function loaded(){
      const stripe=globalStripe();
      if(typeof stripe!=='function')return unavailable();
      clean();
      resolve(stripe);
    }
    if(existing&&globalStripe())return loaded();
    script.addEventListener('load',loaded);
    script.addEventListener('error',unavailable);
    if(!existing){
      script.src=src;
      script.async=true;
      script.referrerPolicy='no-referrer';
      document.head.append(script);
    }
  }).finally(()=>{loading=undefined;});
  return loading;
}

export function StripeCard({publicKey,accountId,authentication,submit,check}:{
  publicKey?:string;accountId?:string;authentication?:true;submit:(confirm:Confirm)=>void;check:()=>void;
}){
  const element=useRef<HTMLDivElement>(null);
  const confirm=useRef<Confirm>();
  const [phase,show]=useState<'loading'|'ready'|'failed'>('loading');
  const [valid,complete]=useState(false);
  const [problem,invalid]=useState(false);
  useEffect(()=>{
    let closed=false;
    let card:Card|undefined;
    const fail=()=>{
      if(closed)return;
      closed=true;
      confirm.current=undefined;
      show('failed');
    };
    const timer=window.setTimeout(fail,18000);
    if(!publicKey||!/^pk_test_[A-Za-z0-9]+$/.test(publicKey)||!accountId||!/^acct_[A-Za-z0-9]+$/.test(accountId))fail();
    else void loadStripe().then(Stripe=>{
      if(closed)return;
      const stripe=Stripe(publicKey,{stripeAccount:accountId});
      if(authentication){
        // Resume the outstanding challenge without replacing the existing
        // payment method or creating a second hosted card field.
        window.clearTimeout(timer);
        confirm.current=token=>stripe.confirmCardPayment(token);
        show('ready');
        return;
      }
      if(!element.current)return fail();
      const color=getComputedStyle(element.current).color;
      const field=stripe.elements().create('card',{style:{base:{fontSize:'16px',color,'::placeholder':{color}}}});
      card=field;
      field.on('ready',()=>{
        if(closed)return;
        window.clearTimeout(timer);
        confirm.current=token=>stripe.confirmCardPayment(token,{payment_method:{card:field}});
        show('ready');
      });
      field.on('change',event=>{
        if(closed)return;
        complete(event.complete===true&&!event.error);
        invalid(!!event.error);
      });
      field.on('loaderror',fail);
      field.mount(element.current);
    }).catch(fail);
    return ()=>{
      closed=true;
      window.clearTimeout(timer);
      confirm.current=undefined;
      try{card?.destroy();}catch{/* An unavailable provider must not break navigation. */}
    };
  },[publicKey,accountId,authentication]);
  if(phase==='failed')return <>
    <p role="alert">Stripe could not load. Check the booking status to try again.</p>
    <button type="button" onClick={check}>Check status</button>
  </>;
  if(authentication)return <>
    <p role="status">{phase==='loading'?'Opening Stripe…':'Finish authenticating your existing Stripe test payment.'}</p>
    <button type="button" className="primary" disabled={phase!=='ready'}
      onClick={()=>{if(confirm.current)submit(confirm.current);}}>Resume authentication</button>
    <button type="button" onClick={check}>Check status</button>
  </>;
  return <>
    <p>Stripe test mode · Use a test card only.</p>
    {phase==='loading'&&<p role="status">Opening the secure card field…</p>}
    <div className="stripe-hosted-card" ref={element} role="group" aria-label="Stripe test card details"/>
    {problem&&<p role="alert">Check the test card details.</p>}
    <button type="button" className="primary" disabled={phase!=='ready'||!valid}
      onClick={()=>{if(valid&&confirm.current)submit(confirm.current);}}>Pay with Stripe test card</button>
  </>;
}
