export function productionOrigin(value: unknown): string;
export function productionProject(ref: unknown, url: unknown, key: unknown): string;
export type OwnerCapabilities = Readonly<{
  settings: boolean; inventory: boolean; calendar: boolean; operations: boolean; media: boolean;
}>;
export function ownerCapabilities(on: (name: string) => boolean): OwnerCapabilities;
