import { useParams, useSearchParams } from "react-router-dom";
import { getService } from "../data/api";
import { appStore, demoContext } from "../data/mockTenant";
import { ensureCustomerEmbedCatalog, getSavedEmbedDraft, getSavedEmbedService } from "../demo-embed/catalog";
import { CustomerEmbedFlow } from "../demo-embed/CustomerEmbedFlow";
import { CustomerJourneyFlow } from "../demo-embed/CustomerJourneyFlow";
import { demoTourWorkspace } from "../demo-onboarding/choice";

export function CustomerEmbedPage() {
  const params = useParams();
  const [search] = useSearchParams();
  ensureCustomerEmbedCatalog();
  const serviceId = params.serviceId || search.get("service") || undefined;
  const portalService = serviceId ? getService(demoContext, serviceId, appStore) : null;
  const unavailable = Boolean(
    (portalService && !portalService.active) ||
      (serviceId && !getSavedEmbedService(serviceId) && getSavedEmbedDraft(serviceId)),
  );
  if (unavailable) {
    return (
      <main className="be-page">
        <section className="be-empty">
          <h1>Booking embed</h1>
          <p>This service is not available for booking.</p>
        </section>
      </main>
    );
  }
  if (demoTourWorkspace()) return <CustomerJourneyFlow serviceId={serviceId} />;
  return <CustomerEmbedFlow serviceId={serviceId} />;
}
