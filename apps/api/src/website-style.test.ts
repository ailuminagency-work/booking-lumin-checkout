import {it,expect} from 'vitest';
import {extractStyleProposal} from './website-style';

it('proposes presentation tokens only from inline evidence, without loading external sheets',()=>{
  expect(extractStyleProposal('<meta name="theme-color" content="#033d4a"><style>'+
    ':root{--spacing:16px;--breakpoint-tablet:810px;--price:5;--payment:confirmed}'+
    'body{font-family:"Inter", sans-serif;background:#ffffff;color:#012830}'+
    'h1,h2{font-family:"Cal Sans"} .card{border-radius:24px}'+
    'button{border-radius:64px}</style><script>--primary:#000000;</script>')).toEqual({
      primary:'#033d4a',spacing:16,tablet:810,bodyFont:'Inter',headingFont:'Cal Sans',
      surface:'#ffffff',text:'#012830',radius:24,button:'pill',
    });
});
it('recognizes owner-review suggestions from inline headings and controls',()=>{
  expect(extractStyleProposal('<h1 style="font-family:Georgia">Heading</h1>'+
    '<button style="border-radius:0px;background-color:#123456">Go</button>')).toEqual({
      headingFont:'Georgia',button:'solid',primary:'#123456',
    });
});
it.each(['','<link rel="stylesheet" href="https://unknown.example.test/styles.css">',
 '<style>:root{--primary:url(other);--font-heading:var(--a);--spacing:99px;--radius:60px}</style>',
 '<script>const html="<style>body {color:#aaaaaa}</style>"</script>',
 '<body style="--price:1;--capacity:7;--origin:test;--availability:true">'])(
  'returns unavailable when no supported style evidence is present',html=>{
    expect(()=>extractStyleProposal(html)).toThrow('NOT_AVAILABLE');
  });
