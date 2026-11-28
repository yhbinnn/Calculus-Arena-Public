export const unitScopes = ["all", 1, 2, 3, 4, 5, 6, 7, 8, 9, 10] as const;
export type UnitScope = (typeof unitScopes)[number];
export function isUnitScope(value: unknown): value is UnitScope {
  return unitScopes.some((scope) => scope === value);
}
export function isRankedUnitScope(value: unknown): boolean {
  return isUnitScope(value) && (value === "all" || value <= 4);
}
export function unitScopeLabel(scope?: UnitScope | null): string {
  return scope == null || scope === "all" ? "All Units" : `Unit ${scope} only`;
}
