#!/usr/bin/env node
import dgram from "node:dgram";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { ApiHealthResponse } from "./aniyomiClient.js";

const DEFAULT_REPO_URL = "https://raw.githubusercontent.com/keiyoushi/extensions/repo/index.min.json";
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

    const finish = () => {
      try {
        socket.close();
      } catch {
        // ignore
      }
      resolve(Array.from(found.values()));
    };

    const timer = setTimeout(finish, timeoutMs);

    socket.on("error", () => {
      clearTimeout(timer);
      finish();
    });

    socket.on("message", (msg, rinfo) => {
      try {
        const parsed = JSON.parse(msg.toString("utf8")) as { app?: string; port?: number };
        if (parsed.app === "Aniyomi" && typeof parsed.port === "number" && parsed.port > 0) {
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
      try {
        socket.setBroadcast(true);
      } catch {
        // ignore
      }
      const payload = Buffer.from(DISCOVERY_MAGIC, "utf8");
      const targets = getBroadcastAddresses();
      const sendAll = () => {
        for (const host of targets) {
          socket.send(payload, DISCOVERY_PORT, host, () => {});
        }
      };
      sendAll();
      setTimeout(sendAll, 600);
    });
  });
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
      const parsed = JSON.parse(raw);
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

  fs.mkdirSync(path.dirname(configPath), { recursive: true });
  fs.writeFileSync(configPath, `${JSON.stringify(nextConfig, null, 2)}\n`, "utf8");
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
  let candidateUrls: string[] = [];

  if (secondArg) {
    const normalized = secondArg.startsWith("http://") || secondArg.startsWith("https://")
      ? secondArg
      : `http://${secondArg}`;
    candidateUrls = [normalized];
  } else {
    console.log("Searching for Aniyomi on your Wi-Fi network...");
    const discovered = await discoverAniyomiOnLan();
    if (discovered.length === 0) {
      throw new Error(
        "Could not find Aniyomi on local Wi-Fi.\n" +
          "  1) Make sure 'Enable local HTTP API server' is ON in Aniyomi.\n" +
          "  2) Make sure phone & PC are on the same Wi-Fi, or pass the phone URL explicitly:\n" +
          `     npm run pair ${code} http://<phone-ip>:8765`,
      );
    }
    candidateUrls = discovered.map((d) => d.url);
  }

  let paired: { url: string; token: string } | null = null;
  let lastError: string | undefined;

  for (const url of candidateUrls) {
    try {
      paired = await exchangeSixDigitCode(url, code);
      break;
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
    }
  }

  if (!paired) {
    throw new Error(lastError ?? "Failed to pair with Aniyomi.");
  }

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
