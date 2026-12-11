import { ashby } from "./ashby";
import { greenhouse } from "./greenhouse";
import { hn } from "./hn";
import { lever } from "./lever";
import { personio } from "./personio";
import { recruitee } from "./recruitee";
import { workable } from "./workable";
import type { CollectorType, SourceAdapter } from "./types";

/** Every source with a collector. */
export const ADAPTERS: Record<CollectorType, SourceAdapter> = { greenhouse, lever, ashby, workable, recruitee, personio, hn };

export function adapterFor(sourceType: string): SourceAdapter | null {
  return Object.hasOwn(ADAPTERS, sourceType) ? ADAPTERS[sourceType as CollectorType] : null;
}

export { CollectorError } from "./types";
export type { CollectedBatch, CollectContext, CollectorType, SourceAdapter } from "./types";
