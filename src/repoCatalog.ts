import dns from "node:dns/promises";
import net from "node:net";

export interface RepoExtensionSource {
  name?: string;
  lang?: string;
  id?: string;
  baseUrl?: string;
}

export interface RepoExtensionEntry {
  name?: string;
  pkg?: string;
  apk?: string;
  lang?: string;
  code?: number;
  version?: string;
  nsfw?: number;
  sources?: RepoExtensionSource[];
}

export interface CatalogSourceMatch {
  repoUrl: string;
  extensionName: string;
  pkg: string;
  version: string;
  nsfw: boolean;
  sourceId: string;
  sourceName: string;
  lang: string;
  baseUrl: string;
}

export interface FilterCatalogResult {
  matches: CatalogSourceMatch[];
  totalMatches: number;
}

const CACHE_TTL_MS = 5 * 60 * 1000;
const MAX_REDIRECTS = 5;

const catalogCache = new Map<string, { expiresAt: number; entries: RepoExtensionEntry[] }>();

export function clearCatalogCache(): void {
  catalogCache.clear();
}

export function normalizeRepoIndexUrl(url: string): string {
  const trimmed = url.trim().replace(/\/+$/, "");
  if (trimmed.endsWith("/index.min.json") || trimmed.endsWith("/index.json")) {
    return trimmed;
  }
  return `${trimmed}/index.min.json`;
}

function isPrivateOrBlockedIp(ip: string): boolean {
  const normalized = ip.toLowerCase();
  if (normalized.startsWith("::ffff:")) {
    return isPrivateOrBlockedIp(normalized.slice(7));
  }

  if (net.isIPv4(normalized)) {
    const parts = normalized.split(".").map(Number);
    if (parts.length !== 4 || parts.some((n) => Number.isNaN(n))) return true;
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true; // link-local / cloud metadata
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
    if (a >= 224) return true; // multicast / reserved
    return false;
  }

  if (net.isIPv6(normalized)) {
    if (normalized === "::" || normalized === "::1") return true;
    if (normalized.startsWith("fc") || normalized.startsWith("fd")) return true; // unique local
    if (normalized.startsWith("fe8") || normalized.startsWith("fe9") || normalized.startsWith("fea") || normalized.startsWith("feb")) {
      return true; // link-local fe80::/10
    }
    if (normalized.startsWith("ff")) return true; // multicast
    return false;
  }

  return true;
}

export async function validateRepoUrl(rawUrl: string): Promise<URL> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error(`Invalid repository URL: ${rawUrl}`);
  }

  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new Error(`Blocked repository URL scheme '${parsed.protocol}'. Only http/https are allowed.`);
  }

  const allowPrivate = process.env.ALLOW_PRIVATE_REPO_URLS === "true";
  if (allowPrivate) {
    return parsed;
  }

  const hostname = parsed.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (hostname === "localhost" || hostname.endsWith(".localhost") || hostname.endsWith(".local")) {
    throw new Error(`Blocked private/local repository host: ${hostname}`);
  }

  if (net.isIP(hostname)) {
    if (isPrivateOrBlockedIp(hostname)) {
      throw new Error(`Blocked private/local IP address: ${hostname}`);
    }
    return parsed;
  }

  const addresses = await dns.lookup(hostname, { all: true });
  if (addresses.length === 0) {
    throw new Error(`DNS resolution returned no addresses for host: ${hostname}`);
  }
  for (const addr of addresses) {
    if (isPrivateOrBlockedIp(addr.address)) {
      throw new Error(`Blocked repository host '${hostname}' resolving to private IP ${addr.address}`);
    }
  }

  return parsed;
}

async function fetchWithSafeRedirects(initialUrl: string): Promise<Response> {
  let currentUrl = initialUrl;

  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const validated = await validateRepoUrl(currentUrl);
    const response = await fetch(validated, {
      headers: { Accept: "application/json" },
      redirect: "manual",
      signal: AbortSignal.timeout(20_000),
    });

    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get("location");
      if (!location) {
        throw new Error(`Redirect (${response.status}) without Location header from ${currentUrl}`);
      }
      if (hop === MAX_REDIRECTS) {
        throw new Error(`Too many redirects (> ${MAX_REDIRECTS}) while fetching ${initialUrl}`);
      }
      currentUrl = new URL(location, validated).toString();
      continue;
    }

    return response;
  }

  throw new Error(`Failed to fetch ${initialUrl}`);
}

export async function fetchExtensionRepoCatalog(repoUrl: string): Promise<RepoExtensionEntry[]> {
  const indexUrl = normalizeRepoIndexUrl(repoUrl);
  const cached = catalogCache.get(indexUrl);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.entries;
  }

  const response = await fetchWithSafeRedirects(indexUrl);
  if (!response.ok) {
    throw new Error(`Failed to fetch repo catalog ${indexUrl}: ${response.status} ${response.statusText}`);
  }
  const data = (await response.json()) as unknown;
  if (!Array.isArray(data)) {
    throw new Error(`Unexpected extension repo format at ${indexUrl}`);
  }

  const entries = data as RepoExtensionEntry[];
  catalogCache.set(indexUrl, {
    expiresAt: Date.now() + CACHE_TTL_MS,
    entries,
  });
  return entries;
}

export function filterCatalogSources(
  repoUrl: string,
  entries: RepoExtensionEntry[],
  options: { query?: string; lang?: string; includeNsfw?: boolean; limit?: number },
): FilterCatalogResult {
  const query = options.query?.trim().toLowerCase() ?? "";
  const lang = options.lang?.trim().toLowerCase() ?? "";
  const includeNsfw = options.includeNsfw ?? true;
  const limit = options.limit ?? 50;

  const matches: CatalogSourceMatch[] = [];
  let totalMatches = 0;

  for (const ext of entries) {
    const isNsfw = ext.nsfw === 1;
    if (!includeNsfw && isNsfw) continue;

    const extName = ext.name ?? "";
    const extPkg = ext.pkg ?? "";
    const extLang = ext.lang ?? "";
    const extVersion = ext.version ?? "";

    const sources =
      Array.isArray(ext.sources) && ext.sources.length > 0
        ? ext.sources
        : [{ name: extName, lang: extLang, id: extPkg, baseUrl: "" }];

    for (const src of sources) {
      const srcName = src.name ?? extName;
      const srcLang = src.lang ?? extLang;
      const srcBaseUrl = src.baseUrl ?? "";
      const srcId = src.id ?? extPkg;

      if (lang && srcLang.toLowerCase() !== lang && extLang.toLowerCase() !== lang) {
        continue;
      }
      if (query) {
        const haystack = `${extName} ${srcName} ${srcBaseUrl} ${extPkg}`.toLowerCase();
        if (!haystack.includes(query)) continue;
      }

      totalMatches++;
      if (matches.length < limit) {
        matches.push({
          repoUrl,
          extensionName: extName,
          pkg: extPkg,
          version: extVersion,
          nsfw: isNsfw,
          sourceId: String(srcId),
          sourceName: srcName,
          lang: srcLang,
          baseUrl: srcBaseUrl,
        });
      }
    }
  }

  return { matches, totalMatches };
}
