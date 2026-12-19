export type { ServiceTemplate, TemplateBuildInput } from "../../../../packages/templates/src/types";
export { X1 } from "../../../../packages/templates/src/helpers";
export { templateRegistry, getTemplate } from "../../../../packages/templates/src/registry";
export {
  allTemplates,
  junkRemoval,
  carDetailing,
  housekeeping,
  vehicleRental,
  equipmentRental,
  tentEventRental,
  pressureWashing,
  landscaping,
} from "../../../../packages/templates/src/templates";
export { getBusinessTemplateDefaults } from "../../../../packages/templates/src/business-defaults";
export type { BusinessTemplateDefaults } from "../../../../packages/templates/src/business-defaults";

import { listTemplates as listAllTemplates } from "../../../../packages/templates/src/registry";
import { readDemoOnboarding } from "./choice";

/** Portal catalog templates. After demo onboarding, none are offered to adopt or change. */
export function listTemplates() {
  if (readDemoOnboarding()) return [];
  return listAllTemplates();
}
