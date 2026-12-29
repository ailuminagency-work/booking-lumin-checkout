import {isBase44Staging} from '../../portal/src/base44-staging';

// Base44 serves Checkout first, even on a hard refresh of an owner route.
// Never take over customer links or provider returns.
export function isEditorEntry({origin,pathname}:Pick<Location,'origin'|'pathname'>) {
  return isBase44Staging(origin) && (pathname==='/' || /^\/booking-journey\/?$/.test(pathname)
    || /^\/(?:portal-preview|services|resources|bookings|calendar|availability|workers|leads|payments|documents|communications|policies|operator|analytics|customers|pricing|invoices|embed|media|integrations|settings)(?:\/|$)/.test(pathname));
}

export function showEditorStartup() {
  const root = document.getElementById('root');
  if (!root || root.hasChildNodes() || !isEditorEntry(window.location)) return;
  // Don't wait on the Portal graph for first paint or recovery.
  if (import.meta.env.DEV) void import('../../portal/src/portal-start.css').catch(() => {});
  const panel = document.createElement('div');
  panel.className = 'lumin-start';
  const mark = document.createElement('span');
  mark.className = 'lumin-mark is-loading';
  mark.setAttribute('aria-hidden','true');
  mark.append(document.createElement('i'));
  const status = document.createElement('span');
  status.setAttribute('role','status');
  status.textContent = 'Opening Booking Lumin…';
  panel.append(mark,status);
  root.append(panel);
  window.setTimeout(() => {
    if (panel.parentNode !== root) return;
    mark.classList.remove('is-loading');
    status.textContent = 'The preview is taking longer than expected. ';
    const retry = document.createElement('button');
    retry.type = 'button';
    retry.textContent = 'Reload preview';
    retry.onclick = () => window.location.reload();
    panel.append(retry);
  }, 20000);
}
