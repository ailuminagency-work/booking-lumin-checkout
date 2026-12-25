import { useState } from "react";
import { Layout } from "../components/Layout";
import { PortalProvider } from "../components/PortalProvider";
import { PortalRoutes } from "../components/PortalRoutes";
import { appStore } from "../data/mockTenant";
import { DemoOnboarding } from "./DemoOnboarding";
import { readDemoOnboarding, type DemoOnboardingRecord } from "./choice";
import { applyDemoServiceScope } from "./scopeStore";
import { syncEmbedCatalogFromStore } from "../demo-embed/catalog";
import { demoContext } from "../data/mockTenant";
import { holdDemoPortalSaves, restoreDemoPortalServices, saveDemoPortalServices, watchDemoPortalServices } from "./demoPortalPersist";
import { restoreJourneyBookings } from "./demoJourney";
import { restoreEmbedBookings } from "./demoEmbedBookings";
import { restoreDemoPanelBookings } from "./demoPanelBookings";

const skipOnboarding = import.meta.env.MODE === "test";

function openScopedPortal(record: DemoOnboardingRecord | null) {
  if (!skipOnboarding) holdDemoPortalSaves(true);
  if (record) applyDemoServiceScope(appStore, record.serviceKey);
  if (!skipOnboarding) {
    restoreDemoPortalServices(appStore);
    restoreJourneyBookings(appStore);
    restoreEmbedBookings(appStore);
    restoreDemoPanelBookings(appStore);
    watchDemoPortalServices(appStore);
    holdDemoPortalSaves(false);
    saveDemoPortalServices(appStore);
  }
  syncEmbedCatalogFromStore(demoContext, appStore);
}

export function DemoPortal({ preview = false }: { preview?: boolean } = {}) {
  const [record, setRecord] = useState<DemoOnboardingRecord | null>(() => {
    const saved = skipOnboarding ? null : readDemoOnboarding();
    openScopedPortal(saved);
    return saved;
  });

  if (!skipOnboarding && !record && !(import.meta.env.DEV && preview)) {
    return (
      <DemoOnboarding
        onComplete={(next) => {
          openScopedPortal(next);
          setRecord(next);
        }}
      />
    );
  }

  return (
    <PortalProvider>
      <Layout>
        <PortalRoutes mode="demo" />
      </Layout>
    </PortalProvider>
  );
}
