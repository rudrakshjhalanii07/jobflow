import "server-only";
import { connection } from "next/server";

/**
 * The current time for a server render. Reading the clock marks the render as
 * per-request (never prerendered), and keeps impure calls out of components.
 */
export async function requestTime(): Promise<number> {
  await connection();
  return Date.now();
}
