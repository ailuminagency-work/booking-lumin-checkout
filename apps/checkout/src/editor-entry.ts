// Base44 starts this workspace as the default preview for the whole monorepo.
// Only hand editor routes to the portal. All booking URLs stay in Checkout.
export function isEditorEntry({hostname,pathname}:Pick<Location,'hostname'|'pathname'>) {
  return import.meta.env.DEV && hostname.endsWith('.imported.base44-preview.app')
    && !import.meta.env.VITE_RUNTIME_MODE && !import.meta.env.VITE_RUNTIME_ENV
    && import.meta.env.VITE_FLOW_LOCAL_HARNESS !== 'true'
    && import.meta.env.VITE_MODE_OWNER_LOCAL_HARNESS !== 'true'
    && (pathname==='/' || /^\/portal-preview(?:\/|$)/.test(pathname) || /^\/services(?:\/|$)/.test(pathname) || /^\/booking-journey\/?$/.test(pathname));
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
