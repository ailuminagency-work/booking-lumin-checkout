// @vitest-environment jsdom
import {afterEach,expect,it} from 'vitest';
import {cleanup,render,screen} from '@testing-library/react';
import {
  BookingCard,defaultFormDesign,formDesignHash,formDesignSchema,formSteps,
  orderedSteps,readFormDesign,type FormDesign,type FormStep,
} from '../src/BookingCard';

afterEach(cleanup);

// Pin the wire format independently of the encoder. Published links and the
// stored owner preference must survive changes to the editor's UI ordering.
const defaults='#bl1-021000020202020202';
const custom:FormDesign={
  contactFirst:true,motion:'fade',button:'pill',progress:'dots',type:'serif',corners:'wide',
  steps:{
    service:{title:1,card:'plain'},schedule:{title:0,card:'outline'},
    customer:{title:2,card:'raised'},review:{title:2,card:'plain'},
    payment:{title:1,card:'outline'},confirmation:{title:0,card:'raised'},
  },
};
const code='#bl1-112112100122201102';

it('keeps the default and contact-first paths ordered through review, payment and confirmation',()=>{
  expect(formSteps).toEqual(['service','schedule','customer','review','payment','confirmation']);
  expect(defaultFormDesign).toMatchObject({contactFirst:false,motion:'slide',button:'round',progress:'line',type:'sans',corners:'soft'});
  for(const step of formSteps)expect(defaultFormDesign.steps[step]).toEqual({title:0,card:'raised'});
  expect(orderedSteps(defaultFormDesign)).toEqual(formSteps);
  expect(orderedSteps(custom)).toEqual(['service','customer','schedule','review','payment','confirmation']);
  expect(formDesignHash(defaultFormDesign)).toBe(defaults);
  expect(readFormDesign(defaults)).toEqual(defaultFormDesign);
  expect(formDesignHash(custom)).toBe(code);
  expect(readFormDesign(code)).toEqual(custom);
});

it('round-trips each valid choice independently in all 18 positions and rejects unsupported digits',()=>{
  for(let i=5;i<code.length;i++){
    const options=i===5||i===9?'01':'012';
    const replace=(value:string)=>code.slice(0,i)+value+code.slice(i+1);
    for(const option of options){
      const hash=replace(option);
      const design=readFormDesign(hash);
      expect(design).not.toBeNull();
      expect(formDesignHash(design!)).toBe(hash);
    }
    expect(readFormDesign(replace(String(options.length)))).toBeNull();
    expect(readFormDesign(replace('x'))).toBeNull();
  }
});

it('never treats malformed links or operational overrides as presentation choices',()=>{
  for(const hash of ['',code.slice(1),code.slice(0,-1),code+'0',code+'\n',code.replace('bl1','bl2'),
    code+'?payment=skip','#'+code,code+'#confirmed',encodeURIComponent(code)]){
    expect(readFormDesign(hash)).toBeNull();
  }
  for(const patch of [
    {price:0},{motion:'spin'},{type:'custom'},{button:'free'},{corners:'20px'},
    {progress:'hidden'},{contactFirst:1},{steps:{...custom.steps,payment:undefined}},
    {steps:{...custom.steps,extra:{title:1,card:'plain'}}},
    {steps:{...custom.steps,review:{title:'Pay later',card:'plain'}}},
    {steps:{...custom.steps,payment:{title:0,card:'plain',required:false}}},
    {steps:{...custom.steps,service:{title:1,card:'unlisted'}}},
  ]){
    const unsupported={...custom,...patch};
    expect(formDesignSchema.safeParse(unsupported).success).toBe(false);
    expect(()=>formDesignHash(unsupported as FormDesign)).toThrow();
  }
});

function card(step:FormStep,preview:boolean,design:FormDesign=custom){
  return <BookingCard step={step} preview={preview} design={design} compact={preview} accent="#342271">
    <button type="button">Next</button>
  </BookingCard>;
}

it('previews the same headings, cards, labels and progress customers see for each step',()=>{
  const view=render(card('service',true));
  const expected=[
    ['service','Choose your experience','plain'],
    ['customer','How can we reach you?','raised'],
    ['schedule','Date & time','outline'],
    ['review','Your summary','plain'],
    ['payment','Review & pay','outline'],
    ['confirmation','Booking confirmed','raised'],
  ] as const;
  expected.forEach(([step,title,treatment],i)=>{
    for(const preview of [true,false]){
      view.rerender(card(step,preview,readFormDesign(code)!));
      const article=screen.getByRole('article');
      expect(article.dataset).toMatchObject({card:treatment,button:'pill',type:'serif',corners:'wide',compact:String(preview)});
      expect(article.style.getPropertyValue('--bl-accent')).toBe('#342271');
      expect(screen.getByRole('heading',{level:2}).textContent).toBe(title);
      expect(screen.getByText('Step '+(i+1)+' of 6')).toBeTruthy();
      expect(article.querySelectorAll('[data-mode="dots"] [data-filled="true"]')).toHaveLength(i+1);
      expect(article.querySelector('[data-motion="fade"]')?.contains(screen.getByRole('button',{name:'Next'}))).toBe(true);
    }
  });
});

it('keeps focus in the owner editor but announces step changes in checkout without needing animation',()=>{
  const view=render(<><input aria-label="Editor"/>{card('service',true,defaultFormDesign)}</>);
  expect(view.container.querySelectorAll('[data-mode="line"] i')).toHaveLength(6);
  const editor=screen.getByRole('textbox');
  editor.focus();
  const quiet:FormDesign={...custom,motion:'none',progress:'count'};
  view.rerender(<><input aria-label="Editor"/>{card('customer',true,quiet)}</>);
  expect(document.activeElement).toBe(editor);
  expect(view.container.querySelector('[data-mode]')).toBeNull();
  expect(view.container.querySelector('[data-motion="none"]')).toBeTruthy();
  expect(screen.getByText('Step 2 of 6')).toBeTruthy();
  view.rerender(<><input aria-label="Editor"/>{card('schedule',false,quiet)}</>);
  expect(document.activeElement).toBe(screen.getByRole('heading',{name:'Date & time'}));
});
