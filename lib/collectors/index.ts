import { greenhouse } from "./greenhouse";
import { lever } from "./lever";
import type { CollectorType, SourceAdapter } from "./types";

/** Every source with a collector. Ashby, Remotive and Arbeitnow join here (milestone 3, step 4). */
export const ADAPTERS: Record<CollectorType, SourceAdapter> = { greenhouse, lever };

export function adapterFor(sourceType: string): SourceAdapter | null {
  return Object.hasOwn(ADAPTERS, sourceType) ? ADAPTERS[sourceType as CollectorType] : null;
}

export { CollectorError } from "./types";
export type { CollectedBatch, CollectContext, CollectorType, SourceAdapter } from "./types";
