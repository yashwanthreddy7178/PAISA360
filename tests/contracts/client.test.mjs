import assert from "node:assert/strict";
import { test } from "node:test";
import { createApiClient } from "@paisa360/api-client";

test("the client calls versioned liveness and returns its typed payload", async () => {
  const controller = new AbortController();
  const client = createApiClient(
    "https://synthetic.example",
    async (url, init) => {
      assert.equal(url, "https://synthetic.example/api/v1/health/live");
      assert.equal(init.headers.Accept, "application/json");
      assert.equal(init.signal, controller.signal);
      return Response.json({ status: "ok" });
    },
  );
  assert.deepEqual(await client.getV1Liveness(controller.signal), {
    status: "ok",
  });
});

test("the client rejects error responses and invalid success bodies", async () => {
  const unavailable = createApiClient("https://synthetic.example", async () =>
    Response.json({ detail: "synthetic-private" }, { status: 503 }),
  );
  await assert.rejects(
    unavailable.getV1Liveness(),
    /^Error: Liveness request failed with HTTP 503\.$/,
  );

  const invalid = createApiClient("https://synthetic.example", async () =>
    Response.json({ status: "unknown" }),
  );
  await assert.rejects(invalid.getV1Liveness(), /Invalid liveness response/);
});
