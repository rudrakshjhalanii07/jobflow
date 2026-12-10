// Lets plain Node (>= 22.18, which strips TypeScript types itself) run the
// app's TypeScript modules from scripts/, without adding a TS runner:
//   - "@/x" resolves to <repo>/x(.ts|.tsx|/index.ts), as in tsconfig paths;
//   - extensionless relative imports resolve to their .ts file;
//   - "server-only" (a guard for the Next.js bundler) becomes an empty module.
// Usage: node --import ./scripts/ts-hooks.mjs scripts/<script>.ts
import { existsSync, statSync } from "node:fs";
import { registerHooks } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const EMPTY_MODULE = "data:text/javascript,export {};";

function asFile(base) {
  for (const candidate of [base, `${base}.ts`, `${base}.tsx`, path.join(base, "index.ts")]) {
    if (existsSync(candidate) && statSync(candidate).isFile()) return pathToFileURL(candidate).href;
  }
  return null;
}

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "server-only") return { url: EMPTY_MODULE, shortCircuit: true };
    if (specifier.startsWith("@/")) {
      const url = asFile(path.join(root, specifier.slice(2)));
      if (url) return { url, shortCircuit: true };
    }
    if ((specifier.startsWith("./") || specifier.startsWith("../")) && context.parentURL?.startsWith("file:")) {
      const url = asFile(path.resolve(path.dirname(fileURLToPath(context.parentURL)), specifier));
      if (url) return { url, shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
});
