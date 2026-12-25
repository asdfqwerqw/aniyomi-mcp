#!/usr/bin/env node
import crypto from "node:crypto";
import dgram from "node:dgram";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { ApiHealthResponse } from "./aniyomiClient.js";

const DEFAULT_REPO_URL = "https://raw.githubusercontent.com/keiyoushi/extensions/repo/index.min.json";
const DEFAULT_API_PORT = 8765;
const DISCOVERY_PORT = Number(process.env.ANIYOMI_DISCOVERY_PORT ?? "48765");
const DISCOVERY_MAGIC = "ANIYOMI_MCP_DISCOVER";

interface DiscoveredPhone {
  url: string;
  ip: string;
  port: number;
}

function getBroadcastAddresses(): string[] {
  const targets = new Set<string>(["255.255.255.255"]);
  if (process.env.ANIYOMI_DISCOVERY_HOST) {
    targets.add(process.env.ANIYOMI_DISCOVERY_HOST.trim());
  }
  const ifaces = os.networkInterfaces();
  for (const entries of Object.values(ifaces)) {
    if (!entries) continue;
    for (const info of entries) {
      if (info.family !== "IPv4" || info.internal || !info.netmask) continue;
      const ipParts = info.address.split(".").map(Number);
      const maskParts = info.netmask.split(".").map(Number);
      if (ipParts.length === 4 && maskParts.length === 4) {
        const bcast = ipParts.map((oct, i) => (oct | (~maskParts[i] & 0xff))).join(".");
        targets.add(bcast);
      }
    }
  }
  return Array.from(targets);
}

function discoverAniyomiOnLan(timeoutMs = 2500): Promise<DiscoveredPhone[]> {
  return new Promise((resolve) => {
    const found = new Map<string, DiscoveredPhone>();
    const socket = dgram.createSocket("udp4");
    let closed = false;
    let retryTimer: NodeJS.Timeout | undefined;

    const finish = () => {
      if (closed) return;
      closed = true;
      clearTimeout(timer);
      if (retryTimer) clearTimeout(retryTimer);
      try {
        socket.close();
      } catch {
        // ignore
      }
      resolve(Array.from(found.values()));
    };

    const timer = setTimeout(finish, timeoutMs);

    socket.on("error", () => {
      finish();
    });

    socket.on("message", (msg, rinfo) => {
      try {
        const parsed = JSON.parse(msg.toString("utf8")) as { app?: string; port?: unknown };
        if (
          parsed.app === "Aniyomi" &&
          typeof parsed.port === "number" &&
          Number.isInteger(parsed.port) &&
          parsed.port >= 1 &&
          parsed.port <= 65535
        ) {
          const url = `http://${rinfo.address}:${parsed.port}`;
          if (!found.has(url)) {
            found.set(url, { url, ip: rinfo.address, port: parsed.port });
          }
        }
      } catch {
        // ignore malformed packets
      }
    });

    socket.bind(0, () => {
      if (closed) return;
      try {
        socket.setBroadcast(true);
      } catch {
        // ignore
      }
      const payload = Buffer.from(DISCOVERY_MAGIC, "utf8");
      const targets = getBroadcastAddresses();
      const sendAll = () => {
        if (closed) return;
        for (const host of targets) {
          try {
            socket.send(payload, DISCOVERY_PORT, host, () => {});
          } catch {
            // ignore send error if socket closed concurrently
          }
        }
      };
      sendAll();
      retryTimer = setTimeout(sendAll, 600);
    });
  });
}

function normalizeExplicitUrl(raw: string): string {
  const hasScheme = /^https?:\/\//i.test(raw);
  const withScheme = hasScheme ? raw : `http://${raw}`;
  let parsed: URL;
  try {
    parsed = new URL(withScheme);
  } catch {
    throw new Error(`Invalid phone API URL: '${raw}' (expected e.g. http://192.168.0.10:8765)`);
  }
  if (!hasScheme && !parsed.port) {
    parsed.port = String(DEFAULT_API_PORT);
  }
  return parsed.origin;
}

async function exchangeSixDigitCode(
  baseUrl: string,
  code: string,
  timeoutMs = 5_000,
): Promise<{ url: string; token: string }> {
  const normalizedUrl = baseUrl.replace(/\/+$/, "");
  const response = await fetch(`${normalizedUrl}/api/pair`, {
    method: "POST",
    headers: {
      Accept: "application/json",
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ code }),
    signal: AbortSignal.timeout(timeoutMs),
  });

  const text = await response.text();
  if (!response.ok) {
    throw new Error(`Pairing rejected by ${normalizedUrl} (HTTP ${response.status}): ${text.slice(0, 200)}`);
  }
  const parsed = JSON.parse(text) as { token?: string };
  if (!parsed.token) {
    throw new Error(`Invalid /api/pair response from ${normalizedUrl}`);
  }
  return { url: normalizedUrl, token: parsed.token };
}

async function fetchHealth(
  baseUrl: string,
  token: string,
  timeoutMs = 3_000,
): Promise<ApiHealthResponse | null> {
  try {
    const response = await fetch(`${baseUrl.replace(/\/+$/, "")}/api/health`, {
      method: "GET",
      headers: {
        Accept: "application/json",
        Authorization: `Bearer ${token}`,
      },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!response.ok) return null;
    return (await response.json()) as ApiHealthResponse;
  } catch {
    return null;
  }
}

function getDefaultMcpConfigPath(): string {
  if (process.env.MCP_CONFIG_PATH && process.env.MCP_CONFIG_PATH.trim().length > 0) {
    return path.resolve(process.env.MCP_CONFIG_PATH.trim());
  }
  return path.join(os.homedir(), ".gemini", "config", "mcp_config.json");
}

function getDistIndexPath(): string {
  const thisDir = path.dirname(fileURLToPath(import.meta.url));
  return path.resolve(thisDir, "index.js").replace(/\\/g, "/");
}

function saveMcpConfig(apiUrl: string, apiToken: string): string {
  const configPath = getDefaultMcpConfigPath();
  let config: Record<string, unknown> = {};
  if (fs.existsSync(configPath)) {
    const raw = fs.readFileSync(configPath, "utf8").trim();
    if (raw) {
      let parsed: unknown;
      try {
        parsed = JSON.parse(raw);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        throw new Error(`Failed to parse existing MCP config at '${configPath}': ${msg}`);
      }
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        config = parsed as Record<string, unknown>;
      }
    }
  }

  const existingServers =
    config.mcpServers && typeof config.mcpServers === "object" && !Array.isArray(config.mcpServers)
      ? (config.mcpServers as Record<string, unknown>)
      : {};

  const existingAniyomi =
    existingServers.aniyomi && typeof existingServers.aniyomi === "object" && !Array.isArray(existingServers.aniyomi)
      ? (existingServers.aniyomi as Record<string, unknown>)
      : {};
  const existingEnv =
    existingAniyomi.env && typeof existingAniyomi.env === "object" && !Array.isArray(existingAniyomi.env)
      ? (existingAniyomi.env as Record<string, string>)
      : {};

  const nextConfig = {
    ...config,
    mcpServers: {
      ...existingServers,
      aniyomi: {
        command: "node",
        args: [getDistIndexPath()],
        env: {
          ...existingEnv,
          ANIYOMI_API_URL: apiUrl,
          ANIYOMI_API_TOKEN: apiToken,
          EXTENSION_REPO_URLS: existingEnv.EXTENSION_REPO_URLS || DEFAULT_REPO_URL,
        },
      },
    },
  };

  const dir = path.dirname(configPath);
  fs.mkdirSync(dir, { recursive: true });
  const tmpPath = path.join(dir, `.mcp_config.${process.pid}.${crypto.randomBytes(6).toString("hex")}.tmp`);
  try {
    fs.writeFileSync(tmpPath, `${JSON.stringify(nextConfig, null, 2)}\n`, {
      encoding: "utf8",
      mode: 0o600,
    });
    fs.renameSync(tmpPath, configPath);
    if (process.platform !== "win32") {
      try {
        fs.chmodSync(configPath, 0o600);
      } catch {
        // ignore chmod errors on filesystems without POSIX permissions
      }
    }
  } catch (err) {
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    } catch {
      // ignore cleanup error
    }
    throw err;
  }
  return configPath;
}

async function main() {
  const positional = process.argv.slice(2).filter((a) => !a.startsWith("--"));
  const firstArg = positional[0]?.trim();
  const secondArg = positional[1]?.trim();

  if (!firstArg || !/^\d{6}$/.test(firstArg)) {
    console.error("Usage:");
    console.error("  npm run pair <6-digit-code>                  # Auto-discover phone on same Wi-Fi");
    console.error("  npm run pair <6-digit-code> <phone-api-url>  # Explicit URL (e.g. Tailscale http://100.x.x.x:8765)");
    console.error("");
    console.error("Get your 6-digit code in Aniyomi:");
    console.error("  Settings -> Advanced -> Local API server (MCP) -> Pair with PC (6-digit code)");
    process.exit(1);
  }

  const code = firstArg;
  let targetUrl: string;

  if (secondArg) {
    targetUrl = normalizeExplicitUrl(secondArg);
  } else {
    console.log("Searching for Aniyomi on your Wi-Fi network...");
    const discovered = await discoverAniyomiOnLan();
    if (discovered.length === 0) {
      throw new Error(
        "Could not find an Aniyomi device in pairing mode on local Wi-Fi.\n" +
          "  1) Tap 'Pair with PC (6-digit code)' in Aniyomi first (active for 5 min).\n" +
          "  2) Make sure phone & PC are on the same Wi-Fi, or pass the phone URL explicitly:\n" +
          `     npm run pair ${code} http://<phone-ip>:8765`,
      );
    }
    if (discovered.length > 1) {
      const list = discovered.map((d) => `  - ${d.url}`).join("\n");
      throw new Error(
        `Multiple Aniyomi devices responded on the network:\n${list}\n` +
          `For security, specify your phone's URL explicitly:\n  npm run pair ${code} <phone-url>`,
      );
    }
    targetUrl = discovered[0].url;
    console.log(`Found Aniyomi at ${targetUrl}`);
  }

  const paired = await exchangeSixDigitCode(targetUrl, code);
  const health = await fetchHealth(paired.url, paired.token);
  const configPath = saveMcpConfig(paired.url, paired.token);

  if (health) {
    console.log(
      `✓ Paired & connected to Aniyomi at ${paired.url} (${health.libraryCount} manga, ${health.sourceCount} sources, ${health.repoCount} repos)`,
    );
  } else {
    console.log(`✓ Paired with Aniyomi at ${paired.url}`);
  }
  console.log(`✓ Updated MCP config: ${configPath}`);
  console.log("  Open a new Antigravity session to start using aniyomi-mcp (24 tools).");
}

main().catch((err) => {
  console.error(`Pairing failed: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
