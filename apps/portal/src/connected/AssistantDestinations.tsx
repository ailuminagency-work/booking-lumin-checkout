import { createContext } from "react";

// The connected shell supplies its route flags. Standalone assistant fixtures have every screen.
export type AssistantScreens = {
  operationsEnabled: boolean;
  inventoryEnabled: boolean;
  journeyEnabled: boolean;
  calendarEnabled: boolean;
  operatingSettings: boolean;
};
export const AssistantDestinations = createContext<AssistantScreens>({
  operationsEnabled: true, inventoryEnabled: true, journeyEnabled: true,
  calendarEnabled: true, operatingSettings: true,
});
