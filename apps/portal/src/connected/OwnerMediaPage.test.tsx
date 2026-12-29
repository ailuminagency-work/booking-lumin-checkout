import {SettingsError} from "@lumin/runtime-client";
import {afterEach, expect, it, vi} from 'vitest';
import {cleanup, fireEvent, render, screen, waitFor, within} from '@testing-library/react';
import {OwnerMediaPage,linkedCovers,pictureLibrary,validateLibrary} from './OwnerMediaPage';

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

it("does not read another role’s media, even when a previously authorized list was open", async () => {
  const client = {
    media:vi.fn(async () => ({tenantId:tenant, assets:[]})),
    mediaContent:vi.fn(), saveMedia:vi.fn(),
  };
  const view = render(<OwnerMediaPage client={client} tenantId={tenant} role="BUSINESS_STAFF" />);
  expect(screen.getByRole("alert")).toHaveTextContent("Only a current business owner");
  expect(client.media).not.toHaveBeenCalled();
  view.rerender(<OwnerMediaPage client={client} tenantId={tenant} role="BUSINESS_OWNER" />);
  await screen.findByText("No assets in this workspace");
  view.rerender(<OwnerMediaPage client={client} tenantId={tenant} role="BUSINESS_STAFF" />);
  expect(screen.queryByLabelText("Upload image")).toBeNull();
  expect(client.media).toHaveBeenCalledOnce();
});

const firstPng = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
const secondPng = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aMuIAAAAASUVORK5CYII=";
it('links the selected service in Media and removes just the link after fresh reads', async () => {
  const serviceId='81000000-0000-4000-8000-000000000021';
  const data={tenantId:tenant,assets:[{id:assetId,mimeType:'image/png',altText:'Cover',bytes:atob(firstPng).length,createdAt:'2026-10-01'}]};
  const link={serviceId,assetId};
  expect(()=>validateLibrary({...data,covers:[link,link]},tenant)).toThrow();
  expect(()=>validateLibrary({...data,covers:[{...link,assetId:nextTenant}]},tenant)).toThrow();
  let covers:typeof link[]=[];
  const client={
    media:vi.fn(async()=>({...data,covers})),
    mediaContent:vi.fn(async()=>({tenantId:tenant,assetId,mimeType:'image/png',contentBase64:firstPng})),
    inventory:vi.fn(async()=>({tenantId:tenant,services:[{id:serviceId,name:'Sunset',mode:'SHARED'}]})),
    saveMedia:vi.fn(async(_tenant:string,input:unknown)=>{
      covers=(input as typeof link).assetId?[link]:[];
      return {...data,covers};
    }),
  };
  render(<OwnerMediaPage client={client as unknown as Parameters<typeof OwnerMediaPage>[0]['client']} tenantId={tenant} role="BUSINESS_OWNER" inventoryEnabled/>);
  fireEvent.click(await screen.findByText('Manage'));
  fireEvent.change(await screen.findByLabelText('Service'),{target:{value:serviceId}});
  fireEvent.click(screen.getByText('Use as cover'));
  await screen.findByText('Cover saved for Sunset.');
  expect(client.saveMedia).toHaveBeenCalledWith(tenant,{action:'setCover',...link,expectedAssetId:null});
  expect((await linkedCovers(client,tenant,[serviceId])).get(serviceId)?.src).toBe('data:image/png;base64,'+firstPng);
  fireEvent.click(screen.getByText('Manage'));
  fireEvent.click(await screen.findByText('Remove cover from Sunset'));
  await screen.findByText('Cover removed from Sunset.');
  expect(client.saveMedia).toHaveBeenCalledWith(tenant,{action:'setCover',serviceId,assetId:null,expectedAssetId:assetId});
  expect((await linkedCovers(client,tenant,[serviceId])).size).toBe(0);
  expect(screen.getByAltText('Cover')).toBeInTheDocument();
});
function mediaClient(failVerification = false) {
  let content = "";
  const library = () => ({
    tenantId:tenant, assets:content ? [{
      id:assetId, mimeType:"image/png", altText:"Small cover", createdAt:"2026-10-01", bytes:atob(content).length,
    }] : [],
  });
  return {
    media:vi.fn(async () => library()),
    mediaContent:vi.fn(async () => ({tenantId:tenant, assetId, mimeType:"image/png",
      contentBase64:failVerification ? secondPng : content})),
    saveMedia:vi.fn(async (_tenant:string, input:unknown) => {
      content = (input as {contentBase64?:string}).contentBase64 ?? "";
      return library();
    }),
  };
}
function sendFile(label:string, body:string) {
  const field = screen.getByLabelText(label);
  const file = new File([Uint8Array.from(atob(body), c => c.charCodeAt(0))],"pixel.png",{type:"image/png"});
  fireEvent.change(field, {target:{files:[file]}});
  fireEvent.submit(field.closest("form")!);
}

it("uploads, verifies the reloaded bytes, replaces the same record and deletes only after confirmation", async () => {
  const client = mediaClient();
  render(<OwnerMediaPage client={client} tenantId={tenant} role="BUSINESS_OWNER" />);
  await screen.findByText("No assets in this workspace");
  fireEvent.change(screen.getByLabelText("Alt text"), {target:{value:"Small cover"}});
  sendFile("Upload image", firstPng);
  const row = within((await screen.findByAltText("Small cover")).closest("article")!);
  expect(client.saveMedia).toHaveBeenCalledWith(tenant,{action:"upload",mimeType:"image/png",altText:"Small cover",contentBase64:firstPng});
  fireEvent.click(row.getByText("Manage"));
  sendFile("Replace Small cover",secondPng);
  await waitFor(() => expect(row.getByAltText("Small cover")).toHaveAttribute("src", "data:image/png;base64," + secondPng));
  expect(client.saveMedia).toHaveBeenCalledWith(tenant,{action:"replace",mimeType:"image/png",assetId,contentBase64:secondPng});
  fireEvent.click(row.getByText("Manage"));
  fireEvent.click(row.getByText("Delete"));
  expect(client.saveMedia).toHaveBeenCalledTimes(2);
  fireEvent.click(row.getByText("Confirm delete"));
  await screen.findByText("Asset deleted.");
  expect(client.saveMedia).toHaveBeenCalledWith(tenant,{action:"delete",assetId});
  expect(screen.queryByAltText("Small cover")).toBeNull();
});

it("gives the assistant's cards a picture of this business only, and checks what the composer saves", async () => {
  const asset = {id:"a0000000-0000-4000-8000-000000000001", tenantId:tenant, mimeType:"image/png", bytes:8, altText:"Boat at sunset"}, src = "data:image/png;base64," + firstPng;
  const content = vi.fn(), media = vi.fn(async () => ({tenantId:tenant, assets:[] as unknown[]})), saveMedia = vi.fn();
  const library = pictureLibrary({mediaContent:content, media, saveMedia} as never, tenant);
  const file = {tenantId:tenant, assetId:asset.id, mimeType:"image/png", contentBase64:firstPng};
  content.mockResolvedValueOnce(file);
  expect(await library.open(asset.id)).toBe(src);
  expect(content).toHaveBeenLastCalledWith(tenant, asset.id);
  for (const wrong of [{tenantId:"b0000000-0000-4000-8000-000000000002"}, {assetId:"b0000000-0000-4000-8000-000000000002"}, {contentBase64:btoa("<svg onload=alert(1)>")}]) {
    content.mockResolvedValueOnce({...file, ...wrong});
    await expect(library.open(asset.id)).rejects.toBeInstanceOf(SettingsError);
  }
  saveMedia.mockResolvedValueOnce({tenantId:tenant, assets:[asset]});
  await library.add(src, asset.altText);
  expect(saveMedia).toHaveBeenCalledExactlyOnceWith(tenant, {action:"upload", mimeType:"image/png", contentBase64:firstPng, altText:asset.altText});
  // The answer does not have it, or never came: nobody may say that it is saved, and nothing is sent twice.
  saveMedia.mockResolvedValueOnce({tenantId:tenant, assets:[]});
  await expect(library.add(src, asset.altText)).rejects.toThrow("could not be verified");
  saveMedia.mockRejectedValueOnce(new SettingsError("dependency"));
  await expect(library.add(src, asset.altText)).rejects.toThrow("could not be verified");
  media.mockRejectedValueOnce(new SettingsError("dependency"));
  await expect(library.add(src, asset.altText)).rejects.toThrow("Media could not be loaded");
  expect(saveMedia).toHaveBeenCalledTimes(3);
});

it("does not replay a write or show success when a saved image cannot be verified", async () => {
  const client = mediaClient(true);
  render(<OwnerMediaPage client={client} tenantId={tenant} role="BUSINESS_OWNER" />);
  await screen.findByText("No assets in this workspace");
  fireEvent.change(screen.getByLabelText("Alt text"), {target:{value:"Small cover"}});
  sendFile("Upload image", firstPng);
  expect(await screen.findByRole("alert")).toHaveTextContent("could not be verified");
  expect(screen.queryByText("Image saved and verified.")).toBeNull();
  expect(screen.queryByLabelText("Upload image")).toBeNull();
  fireEvent.click(screen.getByText("Reload library"));
  await screen.findByAltText("Small cover");
  expect(client.saveMedia).toHaveBeenCalledOnce();
});

it.each(["tenant", "label", "duplicate"])("rejects an invalid %s before fetching file content", async fault => {
  const item = {id:assetId, tenantId:tenant, mimeType:"image/png", bytes:8, altText:"Private", createdAt:"2026-10-01"};
  const assets = fault === "duplicate" ? [item,item] : [{...item, tenantId:fault === "tenant" ? nextTenant : tenant,
    altText:fault === "label" ? "x".repeat(201) : item.altText}];
  const client = {...mediaClient(), media:vi.fn(async () => ({tenantId:tenant, assets}))};
  render(<OwnerMediaPage client={client} tenantId={tenant} role="BUSINESS_OWNER" />);
  expect(await screen.findByRole("alert")).toBeVisible();
  expect(screen.queryByText("Private")).toBeNull();
  expect(client.mediaContent).not.toHaveBeenCalled();
});
it("drops loaded files when an inventory request reports a lost session", async () => {
  let reject!: (e: Error) => void;
  const client = {...mediaClient(), inventory:() => new Promise<never>((_, fail) => {reject=fail;})};
  await client.saveMedia(tenant,{contentBase64:firstPng});
  render(<OwnerMediaPage client={client} tenantId={tenant} role="BUSINESS_OWNER" inventoryEnabled />);
  await screen.findByAltText("Small cover");
  reject(new SettingsError("session"));
  expect(await screen.findByRole("alert")).toHaveTextContent("session expired");
  expect(screen.queryByAltText("Small cover")).toBeNull();
});
