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

/**
 * The owner's own access to the private media library. A card names a picture only by its id, and what it shows comes from
 * here. The assistant and its provider never get it. Missing where Media is not switched on for this owner.
 */
export type PictureLibrary = {
  /** The picture as a data address. */
  open: (id: string) => Promise<string>;
  /** Saves a prepared picture under this description, and checks that it is there. */
  add: (src: string, description: string) => Promise<void>;
};
export const AssistantPictures = createContext<PictureLibrary | undefined>(undefined);
