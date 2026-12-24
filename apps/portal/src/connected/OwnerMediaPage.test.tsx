import {afterEach, expect, it, vi} from 'vitest';
import {cleanup, render, screen, waitFor} from '@testing-library/react';
import {OwnerMediaPage} from './OwnerMediaPage';

afterEach(cleanup);

const tenant = '81000000-0000-4000-8000-000000000002';
const nextTenant = '81000000-0000-4000-8000-000000000003';
const assetId = '81000000-0000-4000-8000-000000000010';

it('keeps a newer library when an earlier load finishes late', async () => {
  let releaseFirst: (() => void) | undefined;
  const first = new Promise<void>((resolve) => { releaseFirst = resolve; });
  const media = vi.fn(async (requested: string) => {
    if (requested === tenant) {
      await first;
      return {tenantId: tenant, assets: []};
    }
    return {tenantId: nextTenant, assets: [{id: assetId, tenantId: nextTenant, kind: 'image' as const, mimeType: 'image/png' as const, bytes: 12, altText: 'Cover', storageKey: 't/cover', createdAt: '2026-12-20T00:00:00.000Z', updatedAt: '2026-12-20T00:00:00.000Z'}]};
  });
  const mediaContent = vi.fn(async () => ({tenantId: nextTenant, assetId, mimeType: 'image/png', contentBase64: 'iVBORw0KGgo='}));
  const saveMedia = vi.fn(async () => ({tenantId: nextTenant, assets: []}));
  const client = {media, mediaContent, saveMedia};
  const view = render(<OwnerMediaPage client={client} tenantId={tenant} role="BUSINESS_OWNER"/>);
  await waitFor(() => expect(media).toHaveBeenCalledWith(tenant));
  view.rerender(<OwnerMediaPage client={client} tenantId={nextTenant} role="BUSINESS_OWNER"/>);
  await waitFor(() => expect(screen.getByAltText('Cover')).toBeVisible());
  releaseFirst?.();
  await waitFor(() => expect(media).toHaveBeenCalledTimes(2));
  expect(screen.getByAltText('Cover')).toBeVisible();
  expect(screen.queryByText('No images yet.')).toBeNull();
});
