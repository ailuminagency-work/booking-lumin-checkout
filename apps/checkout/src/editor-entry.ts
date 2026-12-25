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
  const status = document.createElement('p');
  status.setAttribute('role','status');
  status.textContent = 'Opening Booking Lumin…';
  root.append(status);
  window.setTimeout(() => {
    if (status.parentNode !== root) return;
    status.textContent = 'The preview is taking longer than expected. ';
    const retry = document.createElement('button');
    retry.type = 'button';
    retry.textContent = 'Reload preview';
    retry.onclick = () => window.location.reload();
    status.append(retry);
  }, 20000);
}
