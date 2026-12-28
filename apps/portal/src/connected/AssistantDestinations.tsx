import { createContext } from "react";
import type { ArrangementQuestion } from "@lumin/workflow";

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

/** The assistant that reads how a booking form should be arranged. Missing where it cannot answer now, and then the fixed patterns of the page do. */
export type ArrangementReader = {
  simulated: boolean;
  rank: (question: ArrangementQuestion, signal: AbortSignal) => Promise<unknown>;
};
export const ArrangementAssistant = createContext<ArrangementReader | undefined>(undefined);
