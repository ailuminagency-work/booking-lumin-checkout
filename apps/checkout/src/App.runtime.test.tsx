import {afterEach,it,expect,vi} from 'vitest';
import {cleanup,render,screen} from '@testing-library/react';
import App from './App';
afterEach(()=>{cleanup();vi.unstubAllEnvs();vi.unstubAllGlobals();vi.restoreAllMocks()});
it.each([['',''],['staging','mock'],['staging','demo'],['production','mock'],['demo','mock']])('withholds the demo checkout for implicit or invalid config %s/%s',(env,mode)=>{
 vi.stubGlobal('location',{protocol:'https:',pathname:'/'});
 vi.stubEnv('BASE_URL','/');vi.stubEnv('VITE_RUNTIME_ENV',env);vi.stubEnv('VITE_RUNTIME_MODE',mode);
 const fetcher=vi.spyOn(globalThis,'fetch');
 render(<App/>);
 expect(screen.getByRole('alert')).toHaveTextContent('Checkout unavailable');
 expect(screen.queryByRole('navigation',{name:'Checkout progress'})).toBeNull();
 expect(fetcher).not.toHaveBeenCalled();
});
it('retains the clearly labeled intentional demo',()=>{
 vi.stubGlobal('location',{protocol:'https:',pathname:'/'});
 vi.stubEnv('BASE_URL','/');vi.stubEnv('VITE_RUNTIME_ENV','demo');vi.stubEnv('VITE_RUNTIME_MODE','demo');
 render(<App/>);
 expect(screen.getByText('Demo checkout')).toBeVisible();expect(screen.getByRole('navigation',{name:'Checkout progress'})).toBeVisible();
});
