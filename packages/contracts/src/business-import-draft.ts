import {z} from 'zod';
import {BusinessType} from './business-profile';
import {CurrencyCode} from './money';

// Website extraction is untrusted evidence. This contract cannot create a business,
// catalog item, price, booking, payment, or owner decision.
const CleanText=(max:number)=>z.string().min(1).max(max).refine(
  text=>text.length<=max && text===text.trim() && !/[\u0000-\u001f\u007f-\u009f]/.test(text)
    && !/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/.test(text),
  'Invalid extracted text',
);
const FactKey=z.string().min(1).max(100).regex(/^[a-z0-9](?:[a-z0-9._-]*[a-z0-9])?$/);
// Not `.url()`: it asks `URL.canParse`, and once a server has used that a few thousand
// times, it refuses every address with a letter such as é in it.
const isUrl=(value:string)=>{try{new URL(value);return true;}catch{return false;}};
const WebsiteUrl=z.string().max(2048).refine(isUrl,'Invalid URL').transform(value=>{
  const url=new URL(value);
  // Persist one canonical origin representation for JS, the API, and SQL.
  // URL handles IDN punycode and scheme case; a terminal DNS dot is equivalent.
  if(url.hostname.endsWith('.'))url.hostname=url.hostname.slice(0,-1);
  return url.href;
}).refine(value=>{
  const url=new URL(value);
  return value.length<=2048 && url.protocol==='https:' && !url.username && !url.password && !value.includes('#')
    && (url.port==='' || Number(url.port)>=1)
    && url.hostname!=='localhost' && !url.hostname.endsWith('.localhost') && !url.hostname.endsWith('.local')
    && url.hostname.length<=253
    && /^([a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(url.hostname)
    && !/^\d+(?:\.\d+){3}$/.test(url.hostname);
},'Expected a canonicalizable HTTPS website URL with a domain hostname');
export const BusinessImportWebsiteUrl=WebsiteUrl;

export const BusinessImportSource=z.object({
  type:z.enum(['website_page','website_image']),
  url:WebsiteUrl,
  observedAt:z.string().datetime({offset:true}),
  excerpt:CleanText(2000).optional(),
}).strict();

export const BusinessImportValidation=z.object({
  state:z.enum(['unverified','needs_clarification','conflicting','unsupported','outdated']),
  reason:CleanText(300).optional(),
}).strict().superRefine((value,ctx)=>{
  if(value.state!=='unverified' && !value.reason){
    ctx.addIssue({code:z.ZodIssueCode.custom,message:'A review reason is required',path:['reason']});
  }
});

const BaseCandidate={
  id:FactKey,
  fieldKey:FactKey,
  source:BusinessImportSource,
  confidence:z.number().finite().min(0).max(1),
  validation:BusinessImportValidation,
  decision:z.literal('pending'),
};

const TextCandidate=z.object({
  ...BaseCandidate,
  kind:z.enum(['business_name','business_type','contact','location','service','package',
    'resource','service_area','business_hours','policy','customer_requirement',
    'existing_form','booking_experience']),
  value:CleanText(4000),
}).strict();

const PriceCandidate=z.object({
  ...BaseCandidate,
  kind:z.literal('price'),
  value:z.object({
    subjectKey:FactKey,
    quotedText:CleanText(500),
    proposedMinorUnits:z.number().int().safe().min(0).optional(),
    currency:CurrencyCode.optional(),
  }).strict(),
}).strict();

export const BusinessImportCandidate=z.union([TextCandidate,PriceCandidate]);
export type BusinessImportCandidate=z.infer<typeof BusinessImportCandidate>;

/** Intake only: all decisions remain pending until a separate authenticated owner action. */
export const CreateBusinessImportDraft=z.object({
  schemaVersion:z.literal(1),
  websiteUrl:WebsiteUrl,
  candidates:z.array(BusinessImportCandidate).min(1).max(100),
}).strict().superRefine((draft,ctx)=>{
  const websiteOrigin=new URL(draft.websiteUrl).origin;
  const ids=new Set<string>();
  const facts=new Set<string>();
  const groups=new Map<string,Array<{index:number;value:string;state:string}>>();
  draft.candidates.forEach((candidate,index)=>{
    if(ids.has(candidate.id)) ctx.addIssue({code:z.ZodIssueCode.custom,message:'Duplicate candidate ID',path:['candidates',index,'id']});
    ids.add(candidate.id);
    if(new URL(candidate.source.url).origin!==websiteOrigin){
      ctx.addIssue({code:z.ZodIssueCode.custom,message:'Source is outside the submitted website origin',path:['candidates',index,'source','url']});
    }
    const value=candidate.kind==='price'
      ? `${candidate.value.subjectKey}|${candidate.value.quotedText.toLocaleLowerCase('en-US')}|${candidate.value.proposedMinorUnits??''}|${candidate.value.currency??''}`
      : candidate.value.replace(/\s+/g,' ').toLocaleLowerCase('en-US');
    // A caller cannot evade singleton conflicts or repeat a catalog entity by
    // inventing another fieldKey. Different prices for one subject conflict.
    const groupKey=candidate.kind==='business_name' || candidate.kind==='business_type'
      ? candidate.kind
      : candidate.kind==='price' ? `price|${candidate.value.subjectKey}`
      : `${candidate.kind}|${candidate.fieldKey}`;
    const entityKind=['business_name','business_type','service','package','resource'].includes(candidate.kind);
    const factKey=entityKind ? `${candidate.kind}|${value}` : `${groupKey}|${value}|${candidate.source.url}`;
    if(facts.has(factKey)) ctx.addIssue({code:z.ZodIssueCode.custom,message:'Duplicate extracted fact',path:['candidates',index]});
    facts.add(factKey);
    const group=groups.get(groupKey)??[];
    group.push({index,value,state:candidate.validation.state});
    groups.set(groupKey,group);
    if(candidate.kind==='business_type'
      && !BusinessType.safeParse(candidate.value).success
      && !['unsupported','needs_clarification','conflicting'].includes(candidate.validation.state)){
      ctx.addIssue({code:z.ZodIssueCode.custom,message:'Unknown business type needs explicit review',path:['candidates',index,'validation','state']});
    }
    if(candidate.kind==='price'
      && (candidate.value.proposedMinorUnits===undefined || candidate.value.currency===undefined)
      && !['needs_clarification','conflicting'].includes(candidate.validation.state)){
      ctx.addIssue({code:z.ZodIssueCode.custom,message:'Incomplete proposed price needs clarification',path:['candidates',index,'validation','state']});
    }
  });
  for(const group of groups.values()){
    if(new Set(group.map(item=>item.value)).size<=1){
      for(const item of group){
        if(item.state==='conflicting') ctx.addIssue({code:z.ZodIssueCode.custom,message:'Conflict state requires different claims',path:['candidates',item.index,'validation','state']});
      }
      continue;
    }
    for(const item of group){
      if(item.state!=='conflicting') ctx.addIssue({code:z.ZodIssueCode.custom,message:'Contradictory facts must be marked conflicting',path:['candidates',item.index,'validation','state']});
    }
  }
});
export type CreateBusinessImportDraft=z.infer<typeof CreateBusinessImportDraft>;
