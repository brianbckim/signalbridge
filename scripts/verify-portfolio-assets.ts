import fs from "node:fs/promises";
import path from "node:path";

const requiredFiles = [
  "docs/assets/screenshots/01-overview-dashboard.png",
  "docs/assets/screenshots/02-messages-list.png",
  "docs/assets/screenshots/03-message-detail-timeline.png",
  "docs/assets/screenshots/04-webhook-failure-and-replay.png",
  "docs/assets/screenshots/05-operations-dashboard.png",
  "docs/assets/screenshots/06-api-keys.png",
  "docs/assets/screenshots/07-templates.png",
  "docs/assets/demo/signalbridge-walkthrough.webm",
  "docs/assets/diagrams/architecture.mmd",
  "docs/assets/diagrams/message-lifecycle.mmd",
  "docs/assets/diagrams/webhook-delivery.mmd",
  "docs/demo-walkthrough.md",
  "docs/demo-script.md",
  "docs/screenshots.md"
];

const optionalFiles = ["docs/assets/demo/signalbridge-walkthrough.gif"];

async function main() {
  const results = await Promise.all(requiredFiles.map(verifyRequiredFile));
  const optional = await Promise.all(optionalFiles.map(verifyOptionalFile));
  console.log("Demo assets verified:");
  for (const result of [...results, ...optional].filter(Boolean)) {
    console.log(`- ${result}`);
  }
}

async function verifyRequiredFile(filePath: string) {
  const absolute = path.join(process.cwd(), filePath);
  const stat = await fs.stat(absolute).catch(() => null);
  if (!stat) throw new Error(`Missing required demo asset: ${filePath}`);
  if (stat.size <= 0) throw new Error(`Demo asset is empty: ${filePath}`);
  if (filePath.endsWith(".png")) await verifyPng(absolute, filePath);
  if (filePath.endsWith(".webm")) await verifyWebm(absolute, filePath);
  return `${filePath} (${stat.size} bytes)`;
}

async function verifyOptionalFile(filePath: string) {
  const absolute = path.join(process.cwd(), filePath);
  const stat = await fs.stat(absolute).catch(() => null);
  if (!stat) return `${filePath} (not generated; optional)`;
  if (stat.size <= 0) throw new Error(`Optional demo asset is empty: ${filePath}`);
  return `${filePath} (${stat.size} bytes)`;
}

async function verifyPng(absolute: string, displayPath: string) {
  const handle = await fs.open(absolute, "r");
  try {
    const buffer = Buffer.alloc(8);
    await handle.read(buffer, 0, 8, 0);
    if (!buffer.equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
      throw new Error(`Portfolio screenshot is not a PNG: ${displayPath}`);
    }
  } finally {
    await handle.close();
  }
}

async function verifyWebm(absolute: string, displayPath: string) {
  const handle = await fs.open(absolute, "r");
  try {
    const buffer = Buffer.alloc(4);
    await handle.read(buffer, 0, 4, 0);
    if (!buffer.equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3]))) {
      throw new Error(`Portfolio video is not a WebM/Matroska file: ${displayPath}`);
    }
  } finally {
    await handle.close();
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
