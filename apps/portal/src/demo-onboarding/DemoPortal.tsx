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

const skipOnboarding = import.meta.env.MODE === "test";

function openScopedPortal(record: DemoOnboardingRecord | null) {
  if (record) applyDemoServiceScope(appStore, record.serviceKey);
  syncEmbedCatalogFromStore(demoContext, appStore);
}

export function DemoPortal() {
  const [record, setRecord] = useState<DemoOnboardingRecord | null>(() => {
    const saved = skipOnboarding ? null : readDemoOnboarding();
    openScopedPortal(saved);
    return saved;
  });

  if (!skipOnboarding && !record) {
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
