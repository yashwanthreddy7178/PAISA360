import type { paths } from "./schema.js";

export type { components, operations, paths } from "./schema.js";

const livenessPath = "/api/v1/health/live";
type Liveness =
  paths[typeof livenessPath]["get"]["responses"][200]["content"]["application/json"];

export function createApiClient(
  origin: string,
  fetcher: typeof fetch = globalThis.fetch,
) {
  const livenessUrl = new URL(livenessPath, origin);

  return {
    async getV1Liveness(signal?: AbortSignal): Promise<Liveness> {
      const response = await fetcher(livenessUrl.href, {
        headers: { Accept: "application/json" },
        signal,
      });
      if (response.status !== 200) {
        throw new Error(
          `Liveness request failed with HTTP ${response.status}.`,
        );
      }

      const body: unknown = await response.json().catch((error: unknown) => {
        if (error instanceof SyntaxError) {
          throw new Error("Invalid liveness response.");
        }
        throw error;
      });
      if (
        typeof body !== "object" ||
        body === null ||
        !("status" in body) ||
        body.status !== "ok"
      ) {
        throw new Error("Invalid liveness response.");
      }
      return { status: body.status };
    },
  };
}
