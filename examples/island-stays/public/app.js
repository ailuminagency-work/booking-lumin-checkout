const main=document.getElementById('main');
const currency=n=>new Intl.NumberFormat('en-US',{style:'currency',currency:'USD',maximumFractionDigits:2}).format(n/100);
const esc=v=>String(v).replace(/[&<>"']/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
const dayOffset=(d,n)=>new Date(Date.parse(d+'T12:00:00Z')+n*86400000).toISOString().slice(0,10);
const date=d=>new Intl.DateTimeFormat('en-US',{month:'short',day:'numeric',year:'numeric',timeZone:'UTC'}).format(new Date(d+'T12:00:00Z'));
const moneyLine=(left,right)=>'<div class="split"><strong>'+left+'</strong><span class="money">'+right+'</span></div>';
const btn=(id,title,cls='primary')=>'<button type="button" class="'+cls+'" id="'+id+'">'+title+'</button>';
let homes,today,draft,quoted=null,active=null,revision=0,busy=false,err='',routeStamp=0,expiryCheck;
const storeKey='island-stays-draft-v1';
function save(){try{sessionStorage.setItem(storeKey,JSON.stringify(draft));}catch{}}
const fresh=()=>({guests:2,legs:[{home:'aruba',arrival:dayOffset(today,14),departure:dayOffset(today,17)}],attempt:crypto.randomUUID()});
async function api(path,body){
  let response;
  try {response=await fetch('/api/'+path,body===undefined?{}:{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});}
  catch {throw Error('Connection interrupted. Open the trip ledger to check the saved result before retrying.');}
  const json=await response.json();if(!response.ok)throw Error(json.error||'Unable to load the trip.');return json;
}
function changed(){quoted=null;revision++;err='';draft.attempt=crypto.randomUUID();save();}
function message(){return '<div id="message" role="alert" '+(err?'class="alert"':'')+'>'+esc(err)+'</div>';}
function lines(items){
  return items.map(l=>'<div class="legline">'+moneyLine(esc(l.name)+' · '+esc(l.island),currency(l.amount))+'<p class="small">'+date(l.arrival)+' – '+date(l.departure)+'</p>'+(l.available===false?'<strong>Unavailable for these dates</strong>':'')+'</div>').join('');
}
function photoCards(){
  return '<div class="photo-grid">'+homes.map(h=>'<article class="home"><img src="/'+h.slug+'.webp" alt="'+esc(h.name)+' concept property on '+esc(h.island)+'"><div class="hbody"><span class="kicker">'+esc(h.island)+'</span><h3>'+esc(h.name)+'</h3><p class="small">'+currency(h.rate)+' / night · sleeps '+h.guests+'</p></div></article>').join('')+'</div>';
}
function editing(){
  const fields=draft.legs.map((l,i)=>'<fieldset><legend>Stay '+(i+1)+'</legend><div class="fields"><label class="wide">Island and home<select data-i="'+i+'" data-field="home">'+homes.map(h=>'<option value="'+h.slug+'" '+(h.slug===l.home?'selected':'')+'>'+esc(h.island)+' · '+esc(h.name)+'</option>').join('')+'</select></label><label>Arrival <input type="date" required min="'+today+'" data-i="'+i+'" data-field="arrival" value="'+esc(l.arrival)+'"></label><label>Departure <input type="date" required min="'+(l.arrival?dayOffset(l.arrival,1):today)+'" data-i="'+i+'" data-field="departure" value="'+esc(l.departure)+'"></label></div></fieldset>').join('');
  return '<section><p class="kicker">Night Ledger / Vacation rentals</p><h1>Island stays.</h1><p class="intro">Choose a home in the southern Caribbean, or link your stays into one itinerary.</p>'+photoCards()+'<div class="desk"><form class="panel" id="plan-form"><div class="controlhead"><h2>Plan your trip</h2></div><div class="segment" aria-label="Trip type">'+[1,2,3].map(n=>'<button type="button" data-count="'+n+'" aria-pressed="'+(draft.legs.length===n)+'">'+['One island','Two islands','Three islands'][n-1]+'</button>').join('')+'</div><label class="block">Guests<select id="guests">'+[1,2,3,4].map(n=>'<option '+(draft.guests===n?'selected':'')+'>'+n+'</option>').join('')+'</select></label>'+fields+'<button class="primary">Check dates &amp; price</button></form><section id="review" class="panel summary" aria-live="polite" tabindex="-1">'+summary()+'</section></div></section>';
}
function summary(){
  return '<p class="kicker">Itinerary</p><h2>Your quote</h2>'+message()+(quoted?lines(quoted.legs)+moneyLine('Trip total','<span class="total">'+currency(quoted.total)+'</span>')+'<p class="small">USD · '+quoted.guests+' guests · lodging only</p>'+(quoted.legs.every(l=>l.available)?'<div class="actions">'+btn('hold','Hold itinerary for 10 minutes →')+'</div>':'<p class="alert">Choose another home or change your dates, then check again.</p>'):'<p>Check the dates to see nightly charges, availability and the trip total.</p>')+'<p class="small block">Each departure day can be another stay’s arrival day. Transport between islands is booked separately.</p>';
}
function tripBody(t){
  const confirmed=t.state==='confirmed',held=t.state==='held';
  const header=confirmed?'Your trip is confirmed.':held?'Your stays are held.':t.state==='released'?'Hold released.':'Your hold expired.';
  return '<section class="receipt"><p class="kicker">'+esc(t.reference)+' · '+esc(t.state)+'</p><h1>'+header+'</h1><p class="intro">'+(confirmed?'Each stay has a Booking Lumin booking reference. The payment entries are simulated.':held?'Complete the test checkout before '+new Date(t.expires).toLocaleTimeString('en-US',{timeZone:'America/Aruba',hour:'numeric',minute:'2-digit',second:'2-digit'})+' Caribbean time (UTC−4).':'Check fresh dates and availability to reserve another itinerary.')+'</p><div class="panel block">'+lines(t.legs)+moneyLine('Trip total','<span class="total">'+currency(t.total)+'</span>')+'<p class="small">USD · '+t.guests+' guests</p>'+message()+(confirmed?'<div class="block">'+t.legs.map(l=>'<p>'+esc(l.reference)+' · '+esc(l.island)+' · Test payment succeeded</p>').join('')+'</div>':'')+(held?'<form id="confirm-form" class="block"><div class="fields"><label>Guest name<input id="guest-name" name="guest" required maxlength="100" autocomplete="off" placeholder="Sample Guest"></label><label>Guest email<input id="guest-email" name="email" type="email" required maxlength="254" autocomplete="off" placeholder="guest@example.test"></label></div><p class="small block">Use sample guest details. The simulator records one payment per stay and charges no money.</p><div class="actions"><button class="primary">Confirm test booking</button>'+btn('release','Release hold','secondary')+'</div></form>':'')+'<div class="actions"><a class="btn secondary" href="#trips">Open trip ledger</a>'+(!held?'<a class="btn secondary" href="#plan">Plan another trip</a>':'')+'</div></div></section>';
}
async function route(){
  const stamp=++routeStamp;err='';clearTimeout(expiryCheck);const path=location.hash.slice(1)||'plan';
  document.querySelectorAll('nav a').forEach(a=>a.toggleAttribute('aria-current',a.hash==='#'+(path==='plan'?'plan':'trips')));
  if(path==='plan'){active=null;main.innerHTML=editing();return;}
  main.innerHTML='<p role="status">Reading saved itineraries…</p>';
  try{
    const trips=await api('trips');if(stamp!==routeStamp)return;
    if(path==='trips'){
      active=null;main.innerHTML='<section><p class="kicker">Night Ledger / Bookings</p><h1>Trip ledger.</h1><p class="intro">Reservations and holds from this browser’s private sample session.</p><div class="panel block">'+(trips.length?trips.map(t=>'<a class="record" href="#trip/'+t.id+'"><div class="statusline"><strong>'+t.legs.map(l=>esc(l.island)).join(' → ')+'</strong><span class="state">'+esc(t.state)+'</span></div><p>'+date(t.legs[0].arrival)+' – '+date(t.legs.at(-1).departure)+' · '+currency(t.total)+'</p><span class="small">'+esc(t.reference)+'</span></a>').join(''):'<h2>No trips yet</h2><p class="small">Your first held or confirmed itinerary will appear here.</p>')+'<div class="actions"><a href="#plan" class="btn primary">Plan a stay →</a></div></div></section>';return;
    }
    active=trips.find(t=>'trip/'+t.id===path);if(!active)throw Error('This itinerary is unavailable in this browser session.');main.innerHTML=tripBody(active);
    if(active.state==='held')expiryCheck=setTimeout(()=>{if(stamp===routeStamp)route();},Math.max(1500,Date.parse(active.expires)-Date.now()+500));
  }catch(e){if(stamp===routeStamp)main.innerHTML='<section><h1>Trip unavailable</h1><p class="alert" role="alert">'+esc(e.message)+'</p><div class="actions">'+btn('retry','Check again')+'<a href="#plan" class="btn secondary">Plan a stay</a></div></section>';}
}
function changeCount(n){
  const working=draft.legs.slice(0,n);
  while(working.length<n){
    const prior=working.at(-1),start=prior.departure||dayOffset(today,17);
    working.push({home:homes.find(h=>!working.some(l=>l.home===h.slug)).slug,arrival:start,departure:dayOffset(start,2)});
  }
  draft.legs=working;changed();main.innerHTML=editing();main.querySelector('[data-count="'+n+'"]').focus();
}
main.addEventListener('change',e=>{
  const el=e.target;
  if(el.id==='guests')draft.guests=Number(el.value);
  else if(el.dataset.field){const i=Number(el.dataset.i),field=el.dataset.field;
    draft.legs[i][field]=el.value;
    if(field==='departure'&&draft.legs[i+1]&&el.value){draft.legs[i+1].arrival=el.value;const next=main.querySelector('[data-i="'+(i+1)+'"][data-field="arrival"]');next.value=el.value;}
    if(field==='arrival'&&el.value)main.querySelector('[data-i="'+i+'"][data-field="departure"]').min=dayOffset(el.value,1);
  }else return;
  changed();document.getElementById('review').innerHTML=summary();
});
async function perform(fn){
  if(busy)return;busy=true;const stamp=routeStamp;
  main.querySelectorAll('button,input,select').forEach(e=>e.disabled=true);
  try{await fn();}catch(e){if(stamp!==routeStamp)return;err=e.message||'Connection interrupted. Open the trip ledger to check before retrying.';const entry=document.getElementById('message');if(entry){entry.className='alert';entry.textContent=err;entry.scrollIntoView({block:'nearest'});}}
  finally{busy=false;main.querySelectorAll('button,input,select').forEach(e=>e.disabled=false);}
}
main.addEventListener('click',e=>{
  const b=e.target.closest('button');if(!b)return;
  if(b.dataset.count){changeCount(Number(b.dataset.count));return;}
  if(b.id==='retry'){route();return;}
  if(b.id==='hold'&&quoted)perform(async()=>{
    const t=await api('hold',{selection:{legs:draft.legs,guests:draft.guests},version:quoted.version,attempt:draft.attempt});quoted=null;draft.attempt=crypto.randomUUID();save();location.hash='trip/'+t.id;
  });
  if(b.id==='release'&&active)perform(async()=>{await api('trips/'+active.id+'/release',{});await route();});
});
main.addEventListener('submit',e=>{
  e.preventDefault();const form=e.target,stamp=routeStamp;
  if(form.id==='plan-form')perform(async()=>{
    const rev=revision;const q=await api('quote',{legs:draft.legs,guests:draft.guests});if(stamp!==routeStamp||rev!==revision)return;
    quoted=q;err='';const review=document.getElementById('review');review.innerHTML=summary();review.focus();
  });
  if(form.id==='confirm-form'&&active){
    const info={name:form.guest.value,email:form.email.value};
    perform(async()=>{await api('trips/'+active.id+'/confirm',info);await route();main.focus();});
  }
});
addEventListener('hashchange',()=>{route();main.focus();});
async function start(){
  try{
    if(location.pathname==='/owner'){
      document.querySelector('.brand').href='/owner';
      document.querySelector('nav').innerHTML='<a href="/" aria-label="Open guest booking">Guest booking</a><a href="/owner" aria-current="page">Owner ledger</a>';
      const bookings=await api('owner/trips');
      const stays = bookings.reduce((count, trip) => count + trip.legs.length, 0);
      const guests = bookings.reduce((count, trip) => count + trip.guests, 0);
      const metrics = [['Confirmed itineraries', bookings.length], ['Island stays', stays], ['Guests on itineraries', guests]];
      const facts = metrics.map(([label, number]) => '<div><dt>'+label+'</dt><dd>'+number.toLocaleString('en-US')+'</dd></div>').join('');
      const records = bookings.map(trip => {
        const islands = trip.legs.map(leg => esc(leg.island)).join(' → ');
        const references = trip.legs.map(leg => '<p class="small">'+esc(leg.reference)+' · '+esc(leg.state)+'</p>').join('');
        return '<details class="legline"><summary><strong>'+esc(trip.reference)+' · '+esc(trip.guest)+'</strong> · '+islands+' · '+currency(trip.total)+'</summary>'+
          '<p class="small block">'+trip.guests+' guests · Test payment succeeded</p>'+lines(trip.legs.map(leg=>({...leg,name:leg.property})))+references+'</details>';
      }).join('');
      main.innerHTML='<section><p class="kicker">Island Stays</p><h1>Rental bookings.</h1>'+
        '<dl class="metrics">'+facts+'</dl><div class="panel"><h2>Confirmed itineraries</h2>'+
        (records || '<p>No confirmed trips yet.</p>')+'</div></section>';
      return;
    }
    const c=await api('catalog');homes=c.homes;today=c.today;draft=fresh();
    try{const saved=JSON.parse(sessionStorage.getItem(storeKey));if(saved?.legs?.length>=1&&saved.legs.length<=3&&saved.legs.every(l=>homes.some(h=>h.slug===l.home)&&/^\d{4}-\d{2}-\d{2}$/.test(l.arrival)&&/^\d{4}-\d{2}-\d{2}$/.test(l.departure))&&saved.legs[0].arrival>=today&&Number.isInteger(saved.guests)&&saved.guests>=1&&saved.guests<=4&&typeof saved.attempt==='string')draft=saved;}catch{}
    await route();
  }catch{main.innerHTML='<h1>Island stays</h1><p role="alert">The local booking service could not be reached.</p><button id="restart" class="primary">Try again</button>';document.getElementById('restart').onclick=start;}
}
start();
