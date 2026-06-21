import fs from "node:fs/promises";
import path from "node:path";
import argon2 from "argon2";
import { PrismaClient } from "@prisma/client";
import { getEnv } from "@signalbridge/config";
import {
  DEFAULT_SCOPES,
  EVENT_TYPES,
  encryptString,
  generateApiKey,
  hashAddress,
  hashApiKey,
  makeId,
  randomToken
} from "@signalbridge/shared";

const prisma = new PrismaClient();
const env = getEnv();

async function main() {
  const password_hash = await argon2.hash("password123");
  const user = await prisma.user.upsert({
    where: { email: "demo@signalbridge.dev" },
    update: { password_hash, name: "Demo Developer" },
    create: {
      id: makeId("usr"),
      email: "demo@signalbridge.dev",
      password_hash,
      name: "Demo Developer"
    }
  });

  const workspace = await prisma.workspace.upsert({
    where: { slug: "demo" },
    update: { name: "Demo Workspace", plan: "pro" },
    create: {
      id: makeId("ws"),
      name: "Demo Workspace",
      slug: "demo",
      plan: "pro"
    }
  });

  await prisma.workspaceMember.upsert({
    where: { workspace_id_user_id: { workspace_id: workspace.id, user_id: user.id } },
    update: { role: "owner" },
    create: {
      id: makeId("mem"),
      workspace_id: workspace.id,
      user_id: user.id,
      role: "owner"
    }
  });

  const { raw: rawApiKey, prefix } = generateApiKey();
  await prisma.apiKey.upsert({
    where: { key_prefix: prefix },
    update: {},
    create: {
      id: makeId("key"),
      workspace_id: workspace.id,
      name: "Seed development key",
      key_prefix: prefix,
      key_hash: hashApiKey(rawApiKey, env.API_KEY_HASH_SECRET),
      scopes: [...DEFAULT_SCOPES],
      status: "active",
      created_by: user.id
    }
  });

  const orderTemplate = await prisma.template.upsert({
    where: { workspace_id_name_version: { workspace_id: workspace.id, name: "Order confirmation", version: 1 } },
    update: {
      subject_template: "Order {{order_id}} confirmed",
      body_template: "Hi {{name}}, your order {{order_id}} is confirmed."
    },
    create: {
      id: makeId("tmpl"),
      workspace_id: workspace.id,
      name: "Order confirmation",
      channel: "email",
      subject_template: "Order {{order_id}} confirmed",
      body_template: "Hi {{name}}, your order {{order_id}} is confirmed.",
      status: "active",
      version: 1
    }
  });

  await prisma.template.upsert({
    where: { workspace_id_name_version: { workspace_id: workspace.id, name: "Password reset", version: 1 } },
    update: {
      subject_template: "Reset your SignalBridge demo password",
      body_template: "Use this reset code: {{code}}"
    },
    create: {
      id: makeId("tmpl"),
      workspace_id: workspace.id,
      name: "Password reset",
      channel: "email",
      subject_template: "Reset your SignalBridge demo password",
      body_template: "Use this reset code: {{code}}",
      status: "active",
      version: 1
    }
  });

  const webhookSecret = process.env.WEBHOOK_RECEIVER_SECRET ?? `whsec_${randomToken(24)}`;
  const existingWebhook = await prisma.webhookEndpoint.findFirst({
    where: { workspace_id: workspace.id, url: env.WEBHOOK_RECEIVER_URL }
  });
  if (existingWebhook) {
    await prisma.webhookEndpoint.update({
      where: { id: existingWebhook.id },
      data: {
        description: "Local webhook receiver demo",
        subscribed_events: [
          EVENT_TYPES.notificationSent,
          EVENT_TYPES.notificationDelivered,
          EVENT_TYPES.notificationFailed,
          EVENT_TYPES.notificationDeadLettered
        ],
        secret_encrypted: encryptString(webhookSecret, env.ENCRYPTION_KEY_BASE64),
        secret_last_four: webhookSecret.slice(-4),
        status: "active"
      }
    });
  } else {
    await prisma.webhookEndpoint.create({
      data: {
        id: makeId("wh"),
        workspace_id: workspace.id,
        url: env.WEBHOOK_RECEIVER_URL,
        description: "Local webhook receiver demo",
        subscribed_events: [
          EVENT_TYPES.notificationSent,
          EVENT_TYPES.notificationDelivered,
          EVENT_TYPES.notificationFailed,
          EVENT_TYPES.notificationDeadLettered
        ],
        secret_encrypted: encryptString(webhookSecret, env.ENCRYPTION_KEY_BASE64),
        secret_last_four: webhookSecret.slice(-4),
        status: "active"
      }
    });
  }

  await prisma.suppression.upsert({
    where: {
      workspace_id_channel_address_hash: {
        workspace_id: workspace.id,
        channel: "email",
        address_hash: hashAddress("suppressed@example.com", env.API_KEY_HASH_SECRET)
      }
    },
    update: {},
    create: {
      id: makeId("sup"),
      workspace_id: workspace.id,
      channel: "email",
      address_hash: hashAddress("suppressed@example.com", env.API_KEY_HASH_SECRET),
      reason: "manual",
      source: "seed"
    }
  });

  await prisma.auditLog.create({
    data: {
      id: makeId("aud"),
      workspace_id: workspace.id,
      actor_type: "system",
      action: "seed.completed",
      target_type: "workspace",
      target_id: workspace.id,
      metadata_json: { user_id: user.id, template_id: orderTemplate.id }
    }
  });

  const output = {
    dashboard: {
      email: "demo@signalbridge.dev",
      password: "password123"
    },
    workspace_id: workspace.id,
    api_key: rawApiKey,
    api_key_prefix: prefix,
    order_template_id: orderTemplate.id,
    webhook_secret: webhookSecret
  };

  const outputPath = path.join(process.cwd(), "prisma", "seed-output.json");
  await fs.writeFile(outputPath, `${JSON.stringify(output, null, 2)}\n`, "utf8");
  console.log(`Seed complete. Demo API key and webhook secret written to ${outputPath}`);
  console.log(`Demo API key: ${rawApiKey}`);
}

main()
  .catch((error) => {
    console.error(error);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
