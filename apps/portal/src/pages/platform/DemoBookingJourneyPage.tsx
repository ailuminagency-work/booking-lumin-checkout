import { useState } from "react";
import { listServices } from "../../data/api";
import { usePortal } from "../../components/PortalProvider";
import { journeyOffering, restoreJourneyBookings } from "../../demo-onboarding/demoJourney";
import { BookingJourneyComposerPage } from "./BookingJourneyComposer";

export function DemoBookingJourneyPage() {
  const { ctx, store } = usePortal();
  useState(() => {
    restoreJourneyBookings(store);
    return true;
  });
  const catalog = listServices(ctx, store);
  const services = catalog.flatMap((service) => {
    const offering = journeyOffering(service);
    return offering ? [offering] : [];
  });
  if (!services.length) {
    return (
      <section className="owner-catalog owner-journey">
        <h1>Booking Journey Composer</h1>
        <p>Save a service on Services & Pricing before building its booking journey.</p>
      </section>
    );
  }
  return <BookingJourneyComposerPage services={services} catalog={catalog} />;
}
