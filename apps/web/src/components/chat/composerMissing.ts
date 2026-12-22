/** What a new message still needs. An answer to a pending question needs none of it. */
export function composerMissing({
  answering,
  projectSelectionRequired,
  noProviderAvailable,
  providerCatalogPending,
}: {
  answering: boolean;
  projectSelectionRequired: boolean;
  noProviderAvailable: boolean;
  providerCatalogPending: boolean;
}): "project" | "provider" | "connection" | null {
  if (answering) return null;
  if (projectSelectionRequired) return "project";
  if (!noProviderAvailable) return null;
  // The computer has not told us its providers yet.
  return providerCatalogPending ? "connection" : "provider";
}
