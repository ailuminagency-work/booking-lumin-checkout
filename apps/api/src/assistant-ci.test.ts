import {readdirSync,readFileSync} from 'node:fs';
import {expect,it} from 'vitest';

const read=(path:string)=>readFileSync(new URL('../../../'+path,import.meta.url),'utf8');
// Both lists are written by hand. A suite that is missing there never runs, and nothing would turn red.
it('every database test of the assistant runs in CI',()=>{
  const workflow=read('.github/workflows/ci.yml'),integration=read('apps/api/scripts/run-integration.sh');
  const suites=readdirSync(new URL('../../../supabase/tests',import.meta.url)).filter(name=>name.startsWith('assistant')&&name.endsWith('.sql'));
  expect(suites).not.toEqual([]);
  for(const name of suites)expect(workflow,name).toMatch(new RegExp('\\s'+name.replace('.sql','')+'(?:;| |\\\\)'));
  const harnesses=readdirSync(new URL('.',import.meta.url)).filter(name=>/^(?:assistant|outbound).*\.integration\.ts$/.test(name));
  expect(harnesses).not.toEqual([]);
  for(const name of harnesses)expect(integration,name).toContain('  src/'+name);
  for(const [,name] of integration.matchAll(/^ {2}src\/((?:assistant|outbound)[\w.-]+)/gm))expect(harnesses).toContain(name);
});
