export interface RepoExtensionSource {
  name: string;
  lang: string;
  id: string;
  baseUrl: string;
}

export interface RepoExtensionEntry {
  name: string;
  pkg: string;
  apk: string;
  lang: string;
  code: number;
  version: string;
  nsfw: number;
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

export function normalizeRepoIndexUrl(url: string): string {
  const trimmed = url.trim().replace(/\/+$/, "");
  if (trimmed.endsWith("/index.min.json") || trimmed.endsWith("/index.json")) {
    return trimmed;
  }
  return `${trimmed}/index.min.json`;
}

export async function fetchExtensionRepoCatalog(repoUrl: string): Promise<RepoExtensionEntry[]> {
  const indexUrl = normalizeRepoIndexUrl(repoUrl);
  const response = await fetch(indexUrl, {
    headers: { Accept: "application/json" },
    signal: AbortSignal.timeout(20_000),
  });
  if (!response.ok) {
    throw new Error(`Failed to fetch repo catalog ${indexUrl}: ${response.status} ${response.statusText}`);
  }
  const data = (await response.json()) as unknown;
  if (!Array.isArray(data)) {
    throw new Error(`Unexpected extension repo format at ${indexUrl}`);
  }
  return data as RepoExtensionEntry[];
}

export function filterCatalogSources(
  repoUrl: string,
  entries: RepoExtensionEntry[],
  options: { query?: string; lang?: string; includeNsfw?: boolean; limit?: number },
): CatalogSourceMatch[] {
  const query = options.query?.trim().toLowerCase() ?? "";
  const lang = options.lang?.trim().toLowerCase() ?? "";
  const includeNsfw = options.includeNsfw ?? true;
  const limit = options.limit ?? 50;

  const matches: CatalogSourceMatch[] = [];

  for (const ext of entries) {
    const isNsfw = ext.nsfw === 1;
    if (!includeNsfw && isNsfw) continue;

    const sources = ext.sources && ext.sources.length > 0
      ? ext.sources
      : [{ name: ext.name, lang: ext.lang, id: ext.pkg, baseUrl: "" }];

    for (const src of sources) {
      if (lang && src.lang.toLowerCase() !== lang && ext.lang.toLowerCase() !== lang) {
        continue;
      }
      if (query) {
        const haystack = `${ext.name} ${src.name} ${src.baseUrl} ${ext.pkg}`.toLowerCase();
        if (!haystack.includes(query)) continue;
      }

      matches.push({
        repoUrl,
        extensionName: ext.name,
        pkg: ext.pkg,
        version: ext.version,
        nsfw: isNsfw,
        sourceId: src.id,
        sourceName: src.name,
        lang: src.lang || ext.lang,
        baseUrl: src.baseUrl,
      });

      if (matches.length >= limit) {
        return matches;
      }
    }
  }

  return matches;
}
