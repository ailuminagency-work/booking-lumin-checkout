import {expect,it} from 'vitest';
import {alike} from './names';

it.each([['Deep clean','deep  CLEAN'],['Deep clean','Deep cleaning'],['Deep clean','Deep cleans'],['Deep clean','The deep-clean service'],['Deep clean','Deep claen'],
  ['Harbour tour','Harbor Tour'],['Sunset boat tour','Boat tour (sunset)'],['Car wash','Car washes'],['Wash & wax','Wash and wax'],["Men's cut",'Mens cut'],
  ['Boat 2','Boat2'],['Three-day island package','3-day island package'],['Two hour tour','Tour (2 hours)'],['Café crawl','Cafe crawl'],['Service','service'],['Our service','our service'],['Miami to Key West','Miami to Key-West'],['清洁','清洁'],['🛥','🛥'],['🛥 ','🛥']])
('takes %s and %s for the same',(one,other)=>{expect([alike(one,other),alike(other,one)]).toEqual([true,true]);});
it.each([['Office 1','Office 2'],['Small van','Large van'],['Premium','Premium+'],['Premium','Premium Plus'],['Interior clean','Exterior clean'],['Truck wash','Trunk wash'],
  ['Package A','Package B'],['1 bedroom','2 bedrooms'],['Two bedrooms','3 bedrooms'],['One way','Two way'],["Men's cut","Women's cut"],['Express wash','Express wash SUV'],['Sunset sail','Sunset sale'],['Winter tour','Winner tour'],
  ['2 hour tour','2.5 hour tour'],['Paint party','Pint party'],['Miami to Key West','Key West to Miami'],['Half day','Full day'],['大扫除','小扫除'],['かき','かぎ'],['🛥','🚗'],['Tour','']])
('tells %s and %s apart',(one,other)=>{expect([alike(one,other),alike(other,one)]).toEqual([false,false]);});
