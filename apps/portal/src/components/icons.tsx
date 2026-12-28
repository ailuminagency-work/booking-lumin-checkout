import type { ReactNode } from "react";

/**
 * Booking Lumin icon set: one richer stroke library shared by the owner portal
 * navigation and the premium page kit. Presentation only.
 */
const ICONS: Record<string, ReactNode> = {
  pin: <path d="M8 3h8M9 3v6l-3 4v2h12v-2l-3-4V3M12 15v6" />,
  dashboard: (
    <>
      <rect x="3.4" y="3.4" width="7.2" height="7.2" rx="2.1" />
      <rect x="13.4" y="3.4" width="7.2" height="7.2" rx="2.1" />
      <rect x="3.4" y="13.4" width="7.2" height="7.2" rx="2.1" />
      <rect x="13.4" y="13.4" width="7.2" height="7.2" rx="2.1" />
    </>
  ),
  bookings: (
    <>
      <rect x="3.5" y="5" width="17" height="15.4" rx="2.6" />
      <path d="M8 3.2v4.4M16 3.2v4.4M3.5 10.2h17" />
      <path d="m9.2 15.2 2.2 2.2 3.9-4.1" />
    </>
  ),
  form: (
    <>
      <path d="M6.4 3.5h7.2L19 8.8V20a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 5 20V5a1.5 1.5 0 0 1 1.4-1.5Z" />
      <path d="M13.3 3.6V9h5.4" />
      <path d="M8.8 13h4.2M8.8 16.4h2.6" />
    </>
  ),
  services: (
    <>
      <path d="m12 3.4 8.6 4.5-8.6 4.4-8.6-4.4L12 3.4Z" />
      <path d="m3.4 12.2 8.6 4.4 8.6-4.4" />
      <path d="m3.4 16.4 8.6 4.4 8.6-4.4" />
    </>
  ),
  customers: (
    <>
      <circle cx="9.2" cy="8.2" r="3.3" />
      <path d="M3 20a6.2 6.2 0 0 1 12.4 0" />
      <path d="M16.2 5.4a3.1 3.1 0 0 1 0 5.9" />
      <path d="M17.4 14.6A5.4 5.4 0 0 1 21.2 20" />
    </>
  ),
  calendar: (
    <>
      <rect x="3.5" y="5.2" width="17" height="15.2" rx="2.6" />
      <path d="M8 3.2v4.4M16 3.2v4.4M3.5 10.4h17" />
      <path d="M8 14.2h2.2M14 14.2h2.2M8 17.4h2.2M14 17.4h2.2" />
    </>
  ),
  media: (
    <>
      <rect x="3.4" y="4.6" width="17.2" height="14.8" rx="2.6" />
      <circle cx="9" cy="9.8" r="1.7" />
      <path d="m4.6 17 4.6-4.6 3.4 3.4 2.4-2.4 4.4 4.4" />
    </>
  ),
  integrations: (
    <>
      <path d="M9 3.2v4.6M15 3.2v4.6" />
      <path d="M6 7.8h12v3.4a6 6 0 0 1-12 0V7.8Z" />
      <path d="M12 17.2v3.6" />
    </>
  ),
  settings: (
    <>
      <circle cx="12" cy="12" r="3.1" />
      <path d="M19.4 14.6a1.5 1.5 0 0 0 .3 1.7l.1.1a1.8 1.8 0 1 1-2.6 2.6l-.1-.1a1.5 1.5 0 0 0-1.7-.3 1.5 1.5 0 0 0-.9 1.4v.2a1.8 1.8 0 1 1-3.6 0v-.1a1.5 1.5 0 0 0-1-1.4 1.5 1.5 0 0 0-1.7.3l-.1.1a1.8 1.8 0 1 1-2.6-2.6l.1-.1a1.5 1.5 0 0 0 .3-1.7 1.5 1.5 0 0 0-1.4-.9H4.3a1.8 1.8 0 1 1 0-3.6h.1a1.5 1.5 0 0 0 1.4-1 1.5 1.5 0 0 0-.3-1.7l-.1-.1a1.8 1.8 0 1 1 2.6-2.6l.1.1a1.5 1.5 0 0 0 1.7.3h.1a1.5 1.5 0 0 0 .9-1.4V4.3a1.8 1.8 0 1 1 3.6 0v.1a1.5 1.5 0 0 0 .9 1.4 1.5 1.5 0 0 0 1.7-.3l.1-.1a1.8 1.8 0 1 1 2.6 2.6l-.1.1a1.5 1.5 0 0 0-.3 1.7v.1a1.5 1.5 0 0 0 1.4.9h.2a1.8 1.8 0 1 1 0 3.6h-.1a1.5 1.5 0 0 0-1.4.9Z" />
    </>
  ),
  leads: (
    <>
      <circle cx="12" cy="12" r="8.4" />
      <circle cx="12" cy="12" r="4.4" />
      <circle cx="12" cy="12" r="1" />
    </>
  ),
  resources: (
    <>
      <path d="M3.5 7.4a2 2 0 0 1 2-2h3.2l1.8 2.2h7.6a2 2 0 0 1 2 2v8.4a2 2 0 0 1-2 2H5.5a2 2 0 0 1-2-2V7.4Z" />
      <path d="M3.5 11h17" />
    </>
  ),
  workforce: (
    <>
      <circle cx="9" cy="8" r="3.3" />
      <path d="M2.8 20a6.2 6.2 0 0 1 12.4 0" />
      <path d="M16.2 5.2a3.1 3.1 0 0 1 0 5.9" />
      <path d="M17.4 14.6A5.4 5.4 0 0 1 21.2 20" />
    </>
  ),
  journey: (
    <>
      <path d="M6.4 18.2V9.4a3.2 3.2 0 0 1 3.2-3.2h6.6" />
      <circle cx="6.4" cy="19.6" r="1.9" />
      <path d="m14.2 4 2.6 2.2-2.6 2.2" />
      <circle cx="18.6" cy="6.2" r="1.9" />
    </>
  ),
  payments: (
    <>
      <rect x="2.8" y="5.4" width="18.4" height="13.2" rx="2.9" />
      <path d="M2.8 10h18.4" />
      <path d="M6.4 14.6h3.2" />
      <circle cx="17" cy="14.6" r="1.1" />
    </>
  ),
  documents: (
    <>
      <path d="M6.4 3.5h7.2L19 8.8V20a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 5 20V5a1.5 1.5 0 0 1 1.4-1.5Z" />
      <path d="M13.3 3.6V9h5.4" />
      <path d="M8.8 13h6.4M8.8 16.4h4.4" />
    </>
  ),
  communications: (
    <>
      <path d="M4 5.4h16v10.2H9.6L4 19.6V5.4Z" />
      <path d="M8.4 9.6h7.2M8.4 12.6h4.2" />
    </>
  ),
  analytics: (
    <>
      <path d="M4 20V4.4" />
      <path d="M4 20h16" />
      <rect x="7.4" y="15.2" width="3" height="4.8" rx="1.1" />
      <rect x="12.6" y="11.6" width="3" height="8.4" rx="1.1" />
      <rect x="17.8" y="14" width="3" height="6" rx="1.1" />
    </>
  ),
  building: (
    <>
      <path d="M4 20V6.6A1.6 1.6 0 0 1 5.6 5H13v15" />
      <path d="M13 10.2h5.4A1.6 1.6 0 0 1 20 11.8V20" />
      <path d="M2.6 20h18.8" />
      <path d="M7 8.6h2.6M7 12.2h2.6M7 15.8h2.6M15.4 13.6h2M15.4 17h2" />
    </>
  ),
  globe: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M3.5 12h17" />
      <path d="M12 3.5c2.4 2.3 3.7 5.2 3.7 8.5s-1.3 6.2-3.7 8.5c-2.4-2.3-3.7-5.2-3.7-8.5S9.6 5.8 12 3.5Z" />
    </>
  ),
  bell: (
    <>
      <path d="M6.5 10a5.5 5.5 0 0 1 11 0c0 4 1.2 5.6 2 6.6H4.5c.8-1 2-2.6 2-6.6Z" />
      <path d="M10 19.4a2.2 2.2 0 0 0 4 0" />
    </>
  ),
  users: (
    <>
      <circle cx="12" cy="8.2" r="3" />
      <path d="M6.2 20a5.8 5.8 0 0 1 11.6 0" />
      <circle cx="5" cy="10.6" r="1.8" />
      <path d="M2.6 18.4a3.6 3.6 0 0 1 2.6-3.4" />
      <circle cx="19" cy="10.6" r="1.8" />
      <path d="M21.4 18.4a3.6 3.6 0 0 0-2.6-3.4" />
    </>
  ),
  shield: (
    <>
      <path d="M12 3.2 5 6v6c0 4.2 2.9 7.3 7 8.8 4.1-1.5 7-4.6 7-8.8V6l-7-2.8Z" />
      <path d="m9 12 2.2 2.2L15.4 10" />
    </>
  ),
  sparkles: (
    <>
      <path d="m12 3.5 1.7 4.3L18 9.5l-4.3 1.7L12 15.5l-1.7-4.3L6 9.5l4.3-1.7L12 3.5Z" />
      <path d="m18.6 15.4.9 2.1 2.1.9-2.1.9-.9 2.1-.9-2.1-2.1-.9 2.1-.9.9-2.1Z" />
    </>
  ),
  clock: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 7.5V12l3 1.8" />
    </>
  ),
  mail: (
    <>
      <rect x="3" y="5.5" width="18" height="13" rx="2.5" />
      <path d="m4.6 7.6 7.4 5 7.4-5" />
    </>
  ),
  check: <path d="m5 12.5 4.5 4.5L19 7.5" />,
  copy: (
    <>
      <rect x="9" y="9" width="11" height="11" rx="2.2" />
      <path d="M15.4 6.4V5.2A2.2 2.2 0 0 0 13.2 3H5.2A2.2 2.2 0 0 0 3 5.2v8a2.2 2.2 0 0 0 2.2 2.2h1.2" />
    </>
  ),
  link: (
    <>
      <path d="M10.4 13.6a3.9 3.9 0 0 0 5.5 0l2.6-2.6a3.9 3.9 0 0 0-5.5-5.5L11.7 6.8" />
      <path d="M13.6 10.4a3.9 3.9 0 0 0-5.5 0l-2.6 2.6a3.9 3.9 0 0 0 5.5 5.5l1.3-1.3" />
    </>
  ),
  arrowUpRight: (
    <>
      <path d="M7 17 17 7" />
      <path d="M9.2 7H17v7.8" />
    </>
  ),
  star: <path d="m12 3.8 2.6 5.4 5.9.8-4.3 4.1 1 5.9-5.2-2.8-5.2 2.8 1-5.9L3.5 10l5.9-.8L12 3.8Z" />,
  sliders: (
    <>
      <path d="M5 7.5h14M5 16.5h14" />
      <circle cx="9" cy="7.5" r="2.2" />
      <circle cx="15" cy="16.5" r="2.2" />
    </>
  ),
  wallet: (
    <>
      <rect x="3" y="6" width="18" height="13" rx="3" />
      <path d="M3 10.2h18" />
      <circle cx="16.6" cy="14.6" r="1.1" />
    </>
  ),
  image: (
    <>
      <rect x="3.4" y="4.6" width="17.2" height="14.8" rx="2.6" />
      <circle cx="9" cy="9.8" r="1.7" />
      <path d="m4.6 17 4.6-4.6 3.4 3.4 2.4-2.4 4.4 4.4" />
    </>
  ),
  message: (
    <>
      <path d="M4 5.4h16v10.2H9.6L4 19.6V5.4Z" />
      <path d="M8.4 9.6h7.2M8.4 12.6h4.2" />
    </>
  ),
  lock: (
    <>
      <rect x="4.5" y="10.4" width="15" height="10.1" rx="2.6" />
      <path d="M8 10.4V8a4 4 0 0 1 8 0v2.4" />
      <path d="M12 14.4v2.4" />
    </>
  ),
  zap: <path d="M13.4 3 6 13.6h4.6L10 21l7.6-10.6H13L13.4 3Z" />,
  send: (
    <>
      <path d="m4 12 16-7-6 16-3.5-6.4L4 12Z" />
      <path d="m10.5 14.6 4.1-4.1" />
    </>
  ),
  phone: (
    <path d="M7.4 3.6H5.3A2.4 2.4 0 0 0 3 6.4c.6 7.8 6.7 13.9 14.5 14.5a2.4 2.4 0 0 0 2.5-2.4v-2.1l-4-1.6-1.9 1.9a13.9 13.9 0 0 1-4.9-4.9l1.9-1.9-1.7-4Z" />
  ),
  palette: (
    <>
      <path d="M12 3.5a8.5 8.5 0 1 0 0 17c1.4 0 2-.9 2-1.8 0-.6-.3-1-.3-1.7 0-1 .8-1.6 1.8-1.6h1.4a3.6 3.6 0 0 0 3.6-3.6c0-4.6-3.7-8.3-8.5-8.3Z" />
      <circle cx="8.5" cy="9.2" r="1" />
      <circle cx="12" cy="7.6" r="1" />
      <circle cx="15.4" cy="9.6" r="1" />
    </>
  ),
  search: (
    <>
      <circle cx="11" cy="11" r="6.5" />
      <path d="m15.9 15.9 4.1 4.1" />
    </>
  ),
  caretRight: <path d="M9 6.5v11l7-5.5z" fill="currentColor" />,
  plus: <path d="M12 5.5v13M5.5 12h13" />,
  download: (
    <>
      <path d="M12 4v11" />
      <path d="m7.5 11 4.5 4.5 4.5-4.5" />
      <path d="M4.6 20h14.8" />
    </>
  ),
};

export function PortalIcon({ name, size = 18, strokeWidth = 1.6 }: { name: string; size?: number; strokeWidth?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {ICONS[name] ?? ICONS.dashboard}
    </svg>
  );
}
