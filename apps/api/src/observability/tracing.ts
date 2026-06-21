import { NodeSDK } from "@opentelemetry/sdk-node";
import { getNodeAutoInstrumentations } from "@opentelemetry/auto-instrumentations-node";

let sdk: NodeSDK | null = null;

export function startTracing(serviceName: string) {
  if (sdk) return;
  sdk = new NodeSDK({
    serviceName,
    instrumentations: [getNodeAutoInstrumentations()]
  });
  sdk.start();
}

export async function stopTracing() {
  await sdk?.shutdown();
  sdk = null;
}
