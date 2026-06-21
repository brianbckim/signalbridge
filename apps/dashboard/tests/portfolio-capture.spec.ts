import { spawnSync } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";

const root = process.cwd();
const screenshotsDir = path.join(root, "docs/assets/screenshots");
const demoDir = path.join(root, "docs/assets/demo");
const videoTmpDir = path.join(root, "test-results/portfolio-video");
const outputPath = path.join(root, ".signalbridge-portfolio.json");

type PortfolioOutput = {
  dashboard: { email: string; password: string };
  dashboard_url: string;
  messages: {
    delivered: string;
    webhook_retry: string;
  };
  webhook_deliveries: {
    retry_scheduled: string;
    replayed: string;
  };
};

test("capture portfolio screenshots and walkthrough video", async ({ browser }) => {
  test.setTimeout(120_000);
  const portfolio = await readPortfolioOutput();
  await fs.mkdir(screenshotsDir, { recursive: true });
  await fs.mkdir(demoDir, { recursive: true });
  await fs.rm(videoTmpDir, { recursive: true, force: true });
  await fs.mkdir(videoTmpDir, { recursive: true });

  const context = await browser.newContext({
    viewport: { width: 1440, height: 1000 },
    recordVideo: { dir: videoTmpDir, size: { width: 1440, height: 1000 } }
  });
  const page = await context.newPage();
  const video = page.video();

  await login(page, portfolio);

  await page.goto(`${portfolio.dashboard_url}/`);
  await expect(page.getByTestId("overview-page")).toBeVisible();
  await expect(page.getByTestId("overview-metrics")).toBeVisible();
  await settle(page);
  await screenshot(page, "01-overview-dashboard.png");

  await page.goto(`${portfolio.dashboard_url}/messages`);
  await expect(page.getByTestId("messages-page")).toBeVisible();
  await expect(page.getByTestId("messages-table")).toContainText("delivered");
  await expect(page.getByTestId("messages-table")).toContainText("failed");
  await expect(page.getByTestId("messages-table")).toContainText("suppressed");
  await expect(page.getByTestId("messages-table")).toContainText("retry_scheduled");
  await expect(page.getByTestId("messages-table")).toContainText("dead_lettered");
  await settle(page);
  await screenshot(page, "02-messages-list.png");

  await page.goto(`${portfolio.dashboard_url}/messages/${portfolio.messages.delivered}`);
  await expect(page.getByTestId("message-detail-page")).toBeVisible();
  await expect(page.getByTestId("event-timeline-table")).toContainText("notification.accepted");
  await expect(page.getByTestId("event-timeline-table")).toContainText("notification.queued");
  await expect(page.getByTestId("event-timeline-table")).toContainText("notification.sending");
  await expect(page.getByTestId("event-timeline-table")).toContainText("notification.sent");
  await expect(page.getByTestId("event-timeline-table")).toContainText("notification.provider_accepted");
  await expect(page.getByTestId("event-timeline-table")).toContainText("notification.delivered");
  await expect(page.getByTestId("delivery-attempts-table")).toBeVisible();
  await expect(page.getByTestId("message-webhook-deliveries-table")).toBeVisible();
  await settle(page);
  await screenshot(page, "03-message-detail-timeline.png");

  await page.goto(`${portfolio.dashboard_url}/webhooks`);
  await expect(page.getByTestId("webhooks-page")).toBeVisible();
  await expect(page.getByTestId("webhook-endpoints-table")).toBeVisible();
  await expect(deliveryCell(page, portfolio.webhook_deliveries.retry_scheduled)).toBeVisible();
  await expect(deliveryCell(page, portfolio.webhook_deliveries.replayed)).toBeVisible();
  await settle(page);
  await screenshot(page, "04-webhook-failure-and-replay.png");

  const retryRow = deliveryRow(page, portfolio.webhook_deliveries.retry_scheduled);
  await retryRow.getByTitle("Replay").click();
  await expect(retryRow).toContainText(/pending|sending|succeeded/);
  await settle(page);

  await page.goto(`${portfolio.dashboard_url}/operations`);
  await expect(page.getByTestId("operations-page")).toBeVisible();
  await expect(page.getByTestId("workers-table")).toBeVisible();
  await expect(page.getByTestId("dead-letters-table")).toContainText("retry budget exhausted");
  await settle(page);
  await screenshot(page, "05-operations-dashboard.png");

  await page.goto(`${portfolio.dashboard_url}/api-keys`);
  await expect(page.getByTestId("api-keys-page")).toBeVisible();
  await expect(page.getByTestId("api-keys-table")).toContainText("Portfolio screenshot key");
  await expect(page.locator(".secretOnce")).toHaveCount(0);
  await settle(page);
  await screenshot(page, "06-api-keys.png");

  await page.goto(`${portfolio.dashboard_url}/templates`);
  await expect(page.getByTestId("templates-page")).toBeVisible();
  await expect(page.getByTestId("templates-table")).toContainText("Order Confirmation");
  await expect(page.getByTestId("templates-table")).toContainText("Password Reset");
  await expect(page.getByTestId("templates-table")).toContainText("Delivery Failure Notice");
  await expect(page.getByTestId("templates-table").getByText(/^Order confirmation$/)).toHaveCount(0);
  await page.getByTestId("template-preview-panel").locator("select").selectOption({ label: "Order Confirmation" });
  await page.getByTestId("template-preview-panel").getByTitle("Preview template").click();
  await expect(page.getByTestId("template-preview-panel")).toContainText("Order ORD-123 confirmed");
  await settle(page);
  await screenshot(page, "07-templates.png");

  await context.close();
  if (!video) throw new Error("Playwright did not create a video handle.");
  const generatedVideoPath = await video.path();
  const finalVideoPath = path.join(demoDir, "signalbridge-walkthrough.webm");
  await fs.copyFile(generatedVideoPath, finalVideoPath);
  await convertGifIfAvailable(finalVideoPath);
});

async function login(page: Page, portfolio: PortfolioOutput) {
  await page.goto(`${portfolio.dashboard_url}/login`);
  await page.getByLabel("Email").fill(portfolio.dashboard.email);
  await page.getByLabel("Password").fill(portfolio.dashboard.password);
  await page.getByRole("button", { name: "Log in" }).click();
  await expect(page.getByRole("heading", { name: "Overview" })).toBeVisible();
}

async function screenshot(page: Page, filename: string) {
  await page.screenshot({
    path: path.join(screenshotsDir, filename),
    fullPage: true,
    animations: "disabled"
  });
}

function deliveryCell(page: Page, deliveryId: string) {
  return page.getByTestId("webhook-deliveries-table").locator(`code[title="${deliveryId}"]`);
}

function deliveryRow(page: Page, deliveryId: string) {
  return deliveryCell(page, deliveryId).locator("xpath=ancestor::tr");
}

async function settle(page: Page) {
  await page.waitForTimeout(700);
}

async function readPortfolioOutput(): Promise<PortfolioOutput> {
  try {
    return JSON.parse(await fs.readFile(outputPath, "utf8")) as PortfolioOutput;
  } catch (error) {
    throw new Error(`Unable to read ${outputPath}. Run pnpm portfolio:prepare before pnpm portfolio:capture. ${String(error)}`);
  }
}

async function convertGifIfAvailable(webmPath: string) {
  const gifPath = path.join(demoDir, "signalbridge-walkthrough.gif");
  const probe = spawnSync("ffmpeg", ["-version"], { stdio: "ignore" });
  if (probe.status !== 0) {
    console.warn("ffmpeg is unavailable; generated WebM only and skipped optional GIF conversion.");
    return;
  }
  const result = spawnSync(
    "ffmpeg",
    ["-y", "-i", webmPath, "-vf", "fps=8,scale=960:-1:flags=lanczos", gifPath],
    { stdio: "ignore" }
  );
  if (result.status !== 0) {
    console.warn("ffmpeg was found, but GIF conversion failed; generated WebM remains available.");
  }
}
