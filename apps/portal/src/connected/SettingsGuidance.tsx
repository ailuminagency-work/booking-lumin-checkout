import { Link } from "react-router-dom";

// These deep links are shared by the restricted workspace and the operating-settings workspace.
// Only link to destinations supported under the same runtime flags as the surrounding Portal.
type Access = { paymentsAvailable?: boolean; embedAvailable?: boolean; operating?: boolean };

const guides = {
  payments: ["Payment provider setup", "Open a booking to review its recorded payment details.", "/bookings", "Review bookings"],
  documents: ["Invoice settings", "Check the individual booking for any available test invoice.", "/bookings", "Find a booking"],
  domains: ["Domain verification", "Review the business identity associated with your booking form.", "/settings/business", "Review business details"],
  integrations: ["Provider setup", "Review which confirmation channels are planned for this business. Planning alone cannot verify delivery.", "/settings/notifications", "Review notification planning"],
  team: ["Invitations and permission changes", "Check your role next to the selected business in the workspace menu. Switch businesses there to check another membership.", "/settings/business", "Check the selected business"],
  subscription: ["Subscription changes", "Review the current catalog to see which services this business offers. Subscription charges and usage limits are unavailable.", "/services", "Review services"],
  developer: ["Webhook and API key management", "Open a booking to inspect its recorded details. No event is sent externally from Settings.", "/bookings", "Inspect bookings"],
  security: ["Account security changes", "Use Sign out in the workspace header before leaving a shared device. Sign in with the correct account to switch users.", "/settings/business", "Check the selected business"],
  support: ["Support requests", "For a booking issue, find its reference and note the time and the action that failed. Keep private customer information and passwords out of your report.", "/bookings", "Find a booking reference"],
} as const;

export type GuideId = keyof typeof guides;
export function hasSettingsGuide(id: string): id is GuideId {
  return Object.hasOwn(guides, id);
}

export function SettingsGuidance({ id, paymentsAvailable, embedAvailable, operating }: Access & { id: GuideId }) {
  const [feature, hint, destination, label] = guides[id];
  const action: [string, string, string] = id === "payments" && paymentsAvailable
    ? ["Open Payments to see which records and alerts are available to your account.", "/payments", "Open payments"]
    : id === "domains" && embedAvailable
      ? ["Check the booking form for the selected business.", "/embed", "Open booking form"]
      : id === "developer" && operating
        ? ["Review the test integrations available to this business.", "/settings/integrations", "Review test integrations"]
        : [hint, destination, label];
  return <>
    <p role="status">{feature} {["documents", "team", "subscription", "security", "support"].includes(id) ? "are" : "is"} not available yet in this workspace.</p>
    <p>{action[0]}</p>
    <Link to={action[1]}>{action[2]}</Link>
  </>;
}
