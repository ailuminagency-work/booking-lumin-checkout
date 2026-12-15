const paths: Record<string, string> = {
  '/': 'M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z',
  '/businesses': 'M3 21h18M5 21V4h10v17m0-12h5v12M8 8h4m-4 4h4m-4 4h4',
  '/bookings': 'M3 5h18v16H3zM3 10h18M8 3v4m8-4v4m-8 8 3 3 5-5',
  '/economics': 'M3 18l7-7 4 4 7-9m-7 0h7v7',
  '/subscriptions': 'M2 5h20v14H2zM2 10h20M6 15h4',
  '/usage': 'M5 20V10m7 10V4m7 16v-7',
  '/health': 'M2 12h5l3-8 4 16 3-8h5',
  '/integrations': 'M8 3v5m8-5v5M5 8h14v3a7 7 0 0 1-14 0zM12 18v4',
  '/support': 'M3 14v-2a9 9 0 0 1 18 0v5a4 4 0 0 1-4 4h-5M3 12h4v6H3zM21 12h-4v5h4',
  '/audit': 'M6 3h12v18H6zM9 8h6M9 12h6M9 16h3',
  '/permissions': 'M12 2l8 3v6q0 7-8 11-8-4-8-11V5zM9 11l2 2 4-4',
  '/release': 'M4 16v5h16v-5M12 16V3m-6 6 6-6 6 6',
  arrow: 'M5 12h14m-6-6 6 6-6 6', menu: 'M3 6h18M3 12h18M3 18h18', close: 'M5 5l14 14M5 19 19 5',
};

export function CommandIcon({ name }: { name: string }) {
  return <svg aria-hidden="true" width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round"><path d={paths[name]} /></svg>;
}
