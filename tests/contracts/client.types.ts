import { createApiClient, type components } from "@paisa360/api-client";

export const money: components["schemas"]["Money"] = {
  amount: "120.500",
  currency: "USD",
};

export const numericAmount: components["schemas"]["Money"] = {
  // @ts-expect-error The API transports decimals as strings.
  amount: 120.5,
  currency: "USD",
};

export async function getVersionedStatus(): Promise<"ok"> {
  const client = createApiClient("https://synthetic.example");
  return (await client.getV1Liveness()).status;
}
