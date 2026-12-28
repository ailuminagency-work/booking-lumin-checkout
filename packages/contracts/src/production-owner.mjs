// Shared by the Vite client, API and Netlify function. Never infer an approved
// deployment from a browser location, Host header or incoming redirect.
export function productionOrigin(value) {
  if (typeof value === 'string' && /^https:\/\/[a-z0-9.-]+$/.test(value)) {
    const labels = value.slice(8).split('.');
    if (labels.length > 1 && /^[a-z]{2,63}$/.test(labels.at(-1)) &&
        !['local', 'localhost', 'internal'].includes(labels.at(-1)) &&
        labels.every(label => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label)) &&
        !/(?:^|[./-])(?:stage|staging|preview|sandbox)(?:[.-]|$)|--|\.base44-preview\.app$/.test(value)) {
      return value;
    }
  }
  throw new Error('Invalid production origin');
}

export function productionProject(ref, url, key) {
  if (typeof ref !== 'string' || !/^[a-z0-9]{20}$/.test(ref) || ref === 'hqgtjztrsizjrsidtlqt' ||
      url !== 'https://' + ref + '.supabase.co' || typeof key !== 'string' ||
      !/^sb_publishable_[A-Za-z0-9_-]{16,256}$/.test(key)) {
    throw new Error('Invalid production identity configuration');
  }
  return ref;
}

// The first release is limited to existing businesses. No Journey publishing,
// payment processor management or delivery is enabled by this switch.
export function ownerCapabilities(on) {
  const settings = on('OPERATING_SETTINGS');
  const inventory = on('OWNER_INVENTORY');
  const calendar = inventory && settings && on('OWNER_CALENDAR');
  return Object.freeze({ settings, inventory, calendar,
    operations: calendar && on('OWNER_OPERATIONS'),
    media: inventory && on('OWNER_MEDIA') });
}
