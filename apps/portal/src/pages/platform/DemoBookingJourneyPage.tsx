import { useState } from "react";
import { useSearchParams } from "react-router-dom";
import { getTenant, listServices } from "../../data/api";
import { usePortal } from "../../components/PortalProvider";
import { journeyOffering, restoreJourneyBookings } from "../../demo-onboarding/demoJourney";
import { BookingJourneyComposerPage } from "./BookingJourneyComposer";

export function DemoBookingJourneyPage({ serviceId }: { serviceId?: string } = {}) {
  const { ctx, store } = usePortal();
  const [params] = useSearchParams();
  useState(() => {
    restoreJourneyBookings(store);
    return true;
  });
  const catalog = listServices(ctx, store);
  const selectedId = serviceId ?? params.get("service") ?? undefined;
  const services = catalog.flatMap((service) => {
    const offering = journeyOffering(service);
    return offering ? [offering] : [];
  });
  const selected = selectedId ? services.find((service) => service.id === selectedId) : undefined;
  if (!services.length || (selectedId && !selected)) {
    return (
      <section className="owner-catalog owner-journey">
        <h1>Booking Journey Composer</h1>
        <p>{services.length ? "This service is unavailable. Choose a service from Services." : "Save a service on Services before building its booking journey."}</p>
      </section>
    );
  }
  return <BookingJourneyComposerPage services={services} selected={selected} catalog={catalog} timezone={getTenant(ctx, store).timezone} />;
}
