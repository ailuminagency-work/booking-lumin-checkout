/** Browser-only demo onboarding choice. Nothing here talks to a backend. */

export const DEMO_ONBOARDING_KEY = "booking-lumin:demo-onboarding:v1";

export interface DemoServiceChoice {
  key: string;
  label: string;
  /** Matching @lumin/templates key, or null when that type has no catalog template. */
  templateKey: string | null;
  /** Seeded demo catalog names that belong to this type. */
  seedNames: readonly string[];
}

export const DEMO_SERVICE_CHOICES: readonly DemoServiceChoice[] = [
  {
    key: "car-detailing",
    label: "Car Detailing",
    templateKey: "car-detailing",
    seedNames: ["Premium Detail Package", "Car Detailing"],
  },
  {
    key: "housekeeping",
    label: "Housekeeping",
    templateKey: "housekeeping",
    seedNames: ["Deep Clean Visit", "Housekeeping"],
  },
  {
    key: "junk-removal",
    label: "Junk Removal",
    templateKey: "junk-removal",
    seedNames: ["Bulk Item Pickup", "Junk Removal"],
  },
  {
    key: "vehicle-rental",
    label: "Vehicle Rental",
    templateKey: "vehicle-rental",
    seedNames: ["Vehicle Rental"],
  },
  {
    key: "equipment-rental",
    label: "Equipment Rental",
    templateKey: "equipment-rental",
    seedNames: ["Floor Sander Rental", "Equipment Rental"],
  },
  {
    key: "tent-event-rental",
    label: "Tent & Event Rental",
    templateKey: "tent-event-rental",
    seedNames: ["Tent & Event Rental"],
  },
  {
    key: "pressure-washing",
    label: "Pressure Washing",
    templateKey: "pressure-washing",
    seedNames: ["Pressure Washing"],
  },
  {
    key: "landscaping",
    label: "Landscaping",
    templateKey: "landscaping",
    seedNames: ["Landscaping"],
  },
  {
    key: "tours-experiences",
    label: "Tours & experiences",
    templateKey: null,
    seedNames: ["Family Tour Bus"],
  },
];

export function demoTourWorkspace(): boolean {
  return readDemoOnboarding()?.serviceKey === "tours-experiences";
}

export interface DemoOnboardingRecord {
  ownerName: string;
  email: string;
  serviceKey: string;
}

export function demoServiceChoice(serviceKey: string): DemoServiceChoice | undefined {
  return DEMO_SERVICE_CHOICES.find((choice) => choice.key === serviceKey);
}

export function readDemoOnboarding(): DemoOnboardingRecord | null {
  try {
    const raw = localStorage.getItem(DEMO_ONBOARDING_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<DemoOnboardingRecord>;
    if (
      typeof parsed.ownerName !== "string" ||
      typeof parsed.email !== "string" ||
      typeof parsed.serviceKey !== "string" ||
      !demoServiceChoice(parsed.serviceKey)
    ) {
      return null;
    }
    return {
      ownerName: parsed.ownerName,
      email: parsed.email,
      serviceKey: parsed.serviceKey,
    };
  } catch {
    return null;
  }
}

export function saveDemoOnboarding(record: DemoOnboardingRecord): void {
  localStorage.setItem(DEMO_ONBOARDING_KEY, JSON.stringify(record));
}

export function allowedDemoServiceNames(serviceKey: string): ReadonlySet<string> {
  return new Set(demoServiceChoice(serviceKey)?.seedNames ?? []);
}
