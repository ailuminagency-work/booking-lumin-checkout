import {describe,expect,it} from 'vitest';
import {ASSISTANT_RISK,AssistantTurnInput,StartAssistantTurn,assistantReplyBlocks,askAboutLines,filePartNote,linesAskedAbout,ownWords,visibleText,type AssistantReplySpan} from './assistant';

it('bounds a single catalog reference to an explicit owner question in proposal mode',()=>{
  const request={conversationId:crypto.randomUUID(),turnId:crypto.randomUUID(),mode:'act',
    input:{kind:'message',text:'Prepare'},catalogSource:{kind:'text',text:'Interior,59'}};
  const parse=(patch:object)=>StartAssistantTurn.safeParse({...request,...patch}).success;
  expect(parse({})).toBe(true);
  expect(parse({mode:'explain'})).toBe(false);
  expect(parse({input:{kind:'continue'}})).toBe(false);
  for(const catalogSource of [
    {kind:'text',text:'x'.repeat(4000)},{kind:'text',text:'x\u0000y'},
    {kind:'image',src:'https://example.com/menu.png'},{kind:'image',src:'data:image/svg+xml;base64,foo'},
    {kind:'image',src:'data:image/jpeg;base64,'+'a'.repeat(310000)},[request.catalogSource],
    {...request.catalogSource,approved:true},
  ])expect(parse({catalogSource})).toBe(false);
});

const words=(spans:AssistantReplySpan[])=>spans.map(({text})=>text).join('');
/** Every block in one line: `ol 24: Dezember | Januar`. */
const shape=(reply:string)=>assistantReplyBlocks(reply).map(block=>block.type==='list'
  ?(block.ordered?'ol '+block.start:'ul')+': '+block.items.map(words).join(' | '):block.type+': '+words(block.spans));

describe('an answer as blocks',()=>{
  it('keeps the numbers of a list, because people answer "to 2", and "24. Dezember" is a date',()=>{
    expect(shape('1. first\n2. second\n3) third')).toEqual(['ol 1: first | second | third']);
    expect(shape('1. What should it cost?\nFor example $80.\n2. How long does it take?')).toEqual(['ol 1: What should it cost?','paragraph: For example $80.','ol 2: How long does it take?']);
    expect(shape('24. Dezember ist geschlossen.')).toEqual(['ol 24: Dezember ist geschlossen.']);
    expect(shape('24. Dezember\n25. Dezember\n1. Januar\n1. Mai')).toEqual(['ol 24: Dezember | Dezember','ol 1: Januar','ol 1: Mai']);
    expect(shape('2026. was a year')).toEqual(['paragraph: 2026. was a year']);
  });
  it('knows paragraphs with line breaks, headings, points, bold and code',()=>{
    expect(shape('Monday 9 to 5\nTuesday 9 to 5\n\n## Prices ##\n- one\n* two\n\n• three')).toEqual(['paragraph: Monday 9 to 5\nTuesday 9 to 5','heading: Prices','ul: one | two | three']);
    expect(assistantReplyBlocks('Use **#1** or `#2`, not **this')).toEqual([{type:'paragraph',spans:[{text:'Use ',style:'plain'},{text:'#1',style:'bold'},{text:' or ',style:'plain'},
      {text:'#2',style:'code'},{text:', not **this',style:'plain'}]}]);
    expect([shape(''),shape(' \n\n ')]).toEqual([[],[]]);
  });
  it('leaves everything else as the text it is: images, links and HTML',()=>{
    for(const text of ['<img src=x onerror=alert(1)>','[click here](https://evil.example/?q=secret)','![picture](https://evil.example/a.png)','<script>alert(1)</script>','<a href="javascript:alert(1)">x</a>','| a | b |','> quoted'])
      expect(assistantReplyBlocks(text)).toEqual([{type:'paragraph',spans:[{text,style:'plain'}]}]);
    // Also inside of what is allowed.
    expect(shape('- <b>x</b> [y](https://evil.example)')).toEqual(['ul: <b>x</b> [y](https://evil.example)']);
  });
});

describe('text a person can see',()=>{
  it('has no direction marks, hidden letters or tags, and only one kind of line break',()=>{
    expect(visibleText('a\r\nb\rc\u2028d\u2029e\u000bf\u000cg')).toBe('a\nb\nc\nd\ne\nf\ng');
    expect(visibleText('pay\u202egpj.exe \u200bnow\u2060\ufeff\u{e0041}\u{e007f}')).toBe('paygpj.exe now');
    // Letters that look like nothing do not make a name.
    expect(visibleText('\u3164\u115f\uffa0\u2800').trim()).toBe('');
  });
  it('keeps joiners, which emoji and some scripts need',()=>{
    for(const text of ['👩‍👩‍👧','می‌خواهم','مرحبا بالعالم','é','日本語'])expect(visibleText(text)).toBe(text);
  });
  it('can be a question that was copied from a slide, where nobody sees how its lines break',()=>{
    const ask=(text:string)=>AssistantTurnInput.safeParse({kind:'message',text});
    expect(ask('Our new tours\u000bSunset sail, $75').data).toEqual({kind:'message',text:'Our new tours\nSunset sail, $75'});
    for(const text of ['Beep\u0007','\u000b\u000c '])expect(ask(text).success).toBe(false);
  });
});

it('what the page adds about the parts of a file can be told from the words of the owner',()=>{
  expect([filePartNote(1,1),filePartNote(3,12),filePartNote(12,12)]).toEqual(['','\n\n(Part 3 of 12 of my files. The next one follows by itself.)','\n\n(Part 12 of 12 of my files. This is the last one.)']);
  // Also after it was sent, where spaces at the end are gone, and between other messages.
  const said=AssistantTurnInput.parse({kind:'message',text:'Add these, 2 hours each'+filePartNote(3,12)}) as {text:string};
  expect(ownWords([said.text,'And these'+filePartNote(4,12),'Part 3 of 12 costs $5'].join('\n'))).toBe('Add these, 2 hours each\nAnd these\nPart 3 of 12 costs $5');
});
it('lines of a file that the page asks about are not what the owner says, and only whole ones are sent',()=>{
  const question='These lines of my file are on no card. What about them?',words=askAboutLines(['Ironing | $75 | 90 min','> Balcony $25','Two\nlines $9']);
  expect(words).toBe(question+'\n> Ironing | $75 | 90 min\n> > Balcony $25\n> Two lines $9');
  const asked=(AssistantTurnInput.parse({kind:'message',text:'Please look\n\n'+words+'\nThey take an hour'}) as {text:string}).text;
  expect(ownWords(asked+'\nIt is > 5 km')).toBe('Please look\n\nThey take an hour\nIt is > 5 km');
  expect([linesAskedAbout(asked),linesAskedAbout('What about these?')]).toEqual(['Ironing | $75 | 90 min\n> Balcony $25\nTwo lines $9',null]);
  // Wherever the owner goes on in the field: in front of the question, right behind it or below the lines.
  for(const [text,own] of [['They take an hour. '+words,'They take an hour. '],[words.replace(question,question+' They take an hour.'),'They take an hour.\n'],[words+'\n- They take an hour','- They take an hour']] as const)expect([ownWords(text),linesAskedAbout(text)],text).toEqual([own,linesAskedAbout(words)]);
  // Somebody can begin a line like that.
  const own='Our boat trip:\n> 10 people cost $50 each\n< 10 people cost $80 each';
  expect([ownWords(own),linesAskedAbout(own)]).toEqual([own,null]);
  // A line that does not fit any more stays out as a whole, and one that never fits ends at a word.
  expect(askAboutLines(['Express wash $39','Full detail $189','Wax $9'],36)).toBe(question+'\n> Express wash $39');
  expect(askAboutLines(['Full detail with everything $189'],31)).toBe(question+'\n> Full detail with everything');
});

it('a high risk is asked about twice, in words that also fit a change that can be undone, such as a phone number',()=>{
  expect(Object.values(ASSISTANT_RISK).map(({confirm})=>confirm)).toEqual([false,false,true]);
  expect(ASSISTANT_RISK.high.label).not.toMatch(/undo/);
});
