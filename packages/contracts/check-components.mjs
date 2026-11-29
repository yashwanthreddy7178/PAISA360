import { isDeepStrictEqual } from "node:util";
import { readFileSync } from "node:fs";

const [basePath, revisionPath] = process.argv.slice(2);
const base = JSON.parse(readFileSync(basePath, "utf8"));
const revision = JSON.parse(readFileSync(revisionPath, "utf8"));

// Components are exported to TypeScript even before an operation references them.
for (const [group, entries] of Object.entries(base.components ?? {})) {
  for (const [name, value] of Object.entries(entries)) {
    if (!isDeepStrictEqual(value, revision.components?.[group]?.[name])) {
      console.error(`Published component changed: ${group}/${name}`);
      process.exitCode = 1;
    }
  }
}
