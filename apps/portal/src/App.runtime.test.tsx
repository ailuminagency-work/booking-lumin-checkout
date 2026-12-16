import {afterEach,it,expect,vi} from 'vitest';
import {cleanup,render,screen} from '@testing-library/react';
import {MemoryRouter} from 'react-router-dom';
import {PortalApplication} from './App';
afterEach(()=>{cleanup();vi.unstubAllEnvs();vi.restoreAllMocks()});
it.each([['',''],['staging','mock'],['staging','demo'],['production','mock'],['demo','mock']])('withholds demo data for implicit or invalid config %s/%s',(env,mode)=>{
 vi.stubEnv('VITE_RUNTIME_ENV',env);vi.stubEnv('VITE_RUNTIME_MODE',mode);
 vi.stubEnv('VITE_MODE_OWNER_LOCAL_HARNESS','false');vi.stubEnv('VITE_FLOW_LOCAL_HARNESS','false');
 const fetcher=vi.spyOn(globalThis,'fetch');
 render(<MemoryRouter><PortalApplication/></MemoryRouter>);
 expect(screen.getByRole('alert')).toHaveTextContent('Portal unavailable');
 expect(screen.queryByRole('navigation',{name:'Portal sections'})).toBeNull();
 expect(fetcher).not.toHaveBeenCalled();
});
