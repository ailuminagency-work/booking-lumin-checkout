import { useParams, useSearchParams } from "react-router-dom";
import { ensureCustomerEmbedCatalog } from "../demo-embed/catalog";
import { CustomerEmbedFlow } from "../demo-embed/CustomerEmbedFlow";

export function CustomerEmbedPage() {
  const params = useParams();
  const [search] = useSearchParams();
  ensureCustomerEmbedCatalog();
  return <CustomerEmbedFlow serviceId={params.serviceId || search.get("service") || undefined} />;
}
