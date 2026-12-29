import {expect,it} from 'vitest';
import {digits,isDetail,isNumbered} from './price-lists';

it('a line that begins with a number is a name or says something about the one above it',()=>{
  for(const name of ['2 bedroom apartment','2-hour reef trip','90 min massage','22 ft Bowrider','2022 Toyota Corolla','4 x 4 rental','- 3 Zimmer Wohnung','2. City tour','3) Beach shuttle','4 Stunden Segeltour','8 seater van'])expect(isNumbered(digits(name)),name).toBe(true);
  for(const more of ['60 minutes of bliss','2 hours with a guide','30 minutes, hand wash','8 people','90 min','$45 haircut','45 min: $60','2-3 hours','2 Stunden mit zwei Personen','4x5 m','3 hours in total','Haircut 2'])expect(isNumbered(digits(more)),more).toBe(false);
});
it('an item of a numbered list is no detail of the item above it',()=>{
  expect(['2. City tour','3) Beach shuttle $15'].map(line=>isDetail(digits(line)))).toEqual([false,false]);
  expect(['2 hours','2.5 hours','$35, 30 min','Small: $180','Max 12 guests','12.50'].map(line=>isDetail(digits(line)))).toEqual([true,true,true,true,true,true]);
});
