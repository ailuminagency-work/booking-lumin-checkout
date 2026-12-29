import {useEffect,useState} from 'react';
import {z} from 'zod';

// Host-owned presentation travels with the installation, never with a quote,
// service, customer or payment. No remote image requests are accepted here.
export const JourneyAppearance=z.strictObject({
  calendar:z.enum(['native','month','strip']),
  photos:z.array(z.strictObject({
    src:z.string().max(310000).regex(/^data:image\/(?:webp|jpeg);base64,[A-Za-z0-9+/]+={0,2}$/),
    alt:z.string().max(160),
  })).max(4),
});
export type JourneyAppearance=z.infer<typeof JourneyAppearance>;
export const basicAppearance:JourneyAppearance={calendar:'native',photos:[]};
export function readAppearance(value:unknown):JourneyAppearance{
  const result=JourneyAppearance.safeParse(value);
  return result.success?result.data:basicAppearance;
}
export function installationAppearance(value:JourneyAppearance){
  // This fragment appears in an inline module in a host page.
  return JSON.stringify(JourneyAppearance.parse(value)).replace(/</g,'\\u003c').replace(/>/g,'\\u003e')
    .replace(/&/g,'\\u0026').replace(/\u2028/g,'\\u2028').replace(/\u2029/g,'\\u2029');
}

export function JourneyPhotos({appearance,name}:{appearance?:JourneyAppearance;name:string}){
  const [index,select]=useState(0);
  const photos=appearance?.photos??[];
  useEffect(()=>select(0),[photos[0]?.src]);
  const active=Math.min(index,photos.length-1);
  const photo=photos[active];
  if(!photo)return null;
  return <section className="journey-photos" aria-label="Experience photos">
    <figure>
      <img src={photo.src} alt={photo.alt.trim()||name+' · photo '+(active+1)} decoding="async"/>
      {photos.length>1&&<figcaption aria-live="polite">{active+1} / {photos.length}</figcaption>}
    </figure>
    {photos.length>1&&<div className="photo-rail">{photos.map((item,i)=>
      <button key={i} type="button" aria-label={'Show photo '+(i+1)+(item.alt.trim()?' · '+item.alt:'')}
        aria-pressed={i===active} onClick={()=>select(i)}>
        <img src={item.src} alt="" decoding="async"/>
      </button>)}</div>}
  </section>;
}
