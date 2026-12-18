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
import { demoServiceChoice, readDemoOnboarding } from "./choice";

/** Portal catalog templates. After demo onboarding, only the chosen type remains. */
export function listTemplates() {
  const templates = listAllTemplates();
  const record = readDemoOnboarding();
  if (!record) return templates;
  const choice = demoServiceChoice(record.serviceKey);
  if (!choice?.templateKey) return [];
  return templates.filter((template) => template.key === choice.templateKey);
}
