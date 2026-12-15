import {createHash} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import type {Pool, PoolClient} from 'pg';
import {z} from 'zod';
import {
  buildDetailingService, DetailingAvailabilityQuery, DetailingFulfillmentAvailabilityReceipt,
  DetailingFulfillmentQuoteReceipt, DetailingFulfillmentSelection, DetailingOfferReceipt,
  DetailingSchedulingReceipt, PublishDetailingDraft, Selection,
} from '@lumin/contracts';
import {createPricingEngine} from '@lumin/core';
import {DetailingCatalogRender, DetailingFulfillmentSessionToken, DetailingLocationAddressRequirement} from '@lumin/workflow';
import {FlowError, readAvailabilitySlots} from './repository';

const Offer = z.object({
  requirement: DetailingLocationAddressRequirement,
  service: DetailingOfferReceipt.shape.service,
  catalog: DetailingCatalogRender.shape.catalog,
  scheduling: DetailingSchedulingReceipt,
}).strict();

function readFailure(error: unknown): FlowError {
  if (error instanceof FlowError) return error;
  const code = (error as {code?: string}|null)?.code;
  if (code === '42501') return new FlowError('FORBIDDEN');
  if (code === '22023') return new FlowError('INVALID_REQUEST');
  if (code === '0A000' || code === '42883') return new FlowError('UNSUPPORTED_CONFIG');
  if (code === 'P0002') return new FlowError('NOT_AVAILABLE');
  if (['40001','40P01','55P03','57014'].includes(code ?? '')) return new FlowError('CONFLICT');
  return new FlowError('INTERNAL_ERROR');
}

export function createDetailingFulfillmentOfferApi(pool: Pool, approvedInput: readonly string[], clock = Date.now) {
  const approved = PublishDetailingDraft.shape.allowedOrigins.parse([...approvedInput]);
  const origins = JSON.stringify(approved);

  async function offer<T>(token: string, origin: string, locationId: string,
    read: (client: PoolClient, context: z.infer<typeof Offer>) => Promise<T>): Promise<T> {
    if (!approved.includes(origin)) throw new FlowError('FORBIDDEN');
    if (!DetailingFulfillmentSessionToken.safeParse(token).success) throw new FlowError('UNAUTHENTICATED');
    if (!DetailingFulfillmentSelection.shape.locationId.safeParse(locationId).success) throw new FlowError('INVALID_REQUEST');
    const hash = createHash('sha256').update(token).digest('hex');
    let client: PoolClient|undefined;
    let broken = false;
    try {
      client = await pool.connect();
      await client.query('begin isolation level read committed');
      await client.query("set local statement_timeout='5s'");
      await client.query("set local lock_timeout='3s'");
      await client.query('set local role service_role');
      const resolve = async (connection: PoolClient) => {
        const result = await connection.query(
          'select public.resolve_detailing_fulfillment_offer($1::text,$2::text,$3::jsonb,$4::text) result',
          [hash, origin, origins, locationId],
        );
        const parsed = Offer.safeParse(result.rows[0]?.result);
        if (result.rows.length !== 1 || !parsed.success) throw new FlowError('INTERNAL_ERROR');
        const {requirement, service, scheduling, catalog} = parsed.data;
        if (requirement.locationId !== locationId || requirement.serviceId !== service.id ||
            scheduling.serviceId !== service.id || scheduling.tenantId !== service.tenantId ||
            !catalog.locations.some(location => location.id === locationId) ||
            !isDeepStrictEqual(buildDetailingService(service.id, service.tenantId,
              {...catalog, idempotencyKey: 'catalog-validation-0001'}), service)) throw new FlowError('INTERNAL_ERROR');
        if (Date.parse(requirement.expiresAt) <= clock()) throw new FlowError('FORBIDDEN');
        return parsed.data;
      };
      const context = await resolve(client);
      const result = await read(client, context);
      if (!isDeepStrictEqual(await resolve(client), context)) throw new FlowError('CONFLICT');
      await client.query('commit');
      return result;
    } catch (error) {
      try { await client?.query('rollback'); } catch { broken = true; }
      throw readFailure(error);
    } finally {
      client?.release(broken);
    }
  }

  return {
    async quote(token: string, origin: string, input: DetailingFulfillmentSelection): Promise<DetailingFulfillmentQuoteReceipt> {
      const parsed = DetailingFulfillmentSelection.safeParse(input);
      if (!parsed.success) throw new FlowError('INVALID_REQUEST');
      const selected = parsed.data;
      return offer(token, origin, selected.locationId, async (_client, {catalog, requirement, service}) => {
        if (!catalog.packages.some(item => item.id === selected.packageId) ||
            !catalog.vehicles.some(item => item.id === selected.vehicleId) ||
            selected.addonIds.some(id => !catalog.addons.some(item => item.id === id))) throw new FlowError('INVALID_REQUEST');
        const selection = {...selected, addonIds: catalog.addons.filter(item => selected.addonIds.includes(item.id)).map(item => item.id)};
        const serviceSelection = Selection.parse({
          serviceId: service.id, addonIds: selection.addonIds,
          answers: {
            package: {choiceIds: [selection.packageId]},
            vehicle: {choiceIds: [selection.vehicleId]},
            location: {choiceIds: [selection.locationId]},
          },
        });
        let pricing;
        try { pricing = createPricingEngine().price(service, serviceSelection); } catch { throw new FlowError('INVALID_REQUEST'); }
        const receipt = DetailingFulfillmentQuoteReceipt.safeParse({
          schemaVersion: 2, versionId: requirement.versionId, installationId: requirement.installationId,
          serviceId: service.id, expiresAt: requirement.expiresAt, selection, pricing,
          pricingModel: 'package_subtotal_vehicle_multiplier', bookingMode: 'unavailable', paymentMode: 'unavailable',
        });
        if (!receipt.success) throw new FlowError('INTERNAL_ERROR');
        return receipt.data;
      });
    },
    async availability(token: string, origin: string, locationId: string,
      input: DetailingAvailabilityQuery): Promise<DetailingFulfillmentAvailabilityReceipt> {
      const parsed = DetailingAvailabilityQuery.safeParse(input);
      if (!parsed.success) throw new FlowError('INVALID_REQUEST');
      const {from, to} = parsed.data;
      return offer(token, origin, locationId, async (client, {requirement, scheduling, service}) => {
        const availability = await readAvailabilitySlots(client, service.tenantId, service.id, {
          timezone: scheduling.timezone, duration_minutes: service.durationMinutes,
        }, from, to, () => new Date(clock()).toISOString());
        const receipt = DetailingFulfillmentAvailabilityReceipt.safeParse({
          schemaVersion: 2, versionId: requirement.versionId, installationId: requirement.installationId,
          serviceId: service.id, expiresAt: requirement.expiresAt, locationId,
          durationMinutes: availability.durationMinutes, timezone: scheduling.timezone,
          slots: availability.slots.filter(slot => slot.start >= from && slot.end <= to),
        });
        if (!receipt.success || availability.serviceId !== service.id || availability.durationMinutes !== service.durationMinutes) {
          throw new FlowError('INTERNAL_ERROR');
        }
        return receipt.data;
      });
    },
  };
}
