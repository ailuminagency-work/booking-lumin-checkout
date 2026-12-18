// Base44 starts this workspace as the default preview for the whole monorepo.
// Only hand empty editor routes to the portal. All booking URLs stay in Checkout.
export function isEditorEntry({hostname,pathname}:Pick<Location,'hostname'|'pathname'>) {
  return import.meta.env.DEV && hostname.endsWith('.imported.base44-preview.app')
    && !import.meta.env.VITE_RUNTIME_MODE && !import.meta.env.VITE_RUNTIME_ENV
    && import.meta.env.VITE_FLOW_LOCAL_HARNESS !== 'true'
    && import.meta.env.VITE_MODE_OWNER_LOCAL_HARNESS !== 'true'
    && (pathname==='/' || /^\/services(?:\/|$)/.test(pathname) || /^\/booking-journey\/?$/.test(pathname));
}
