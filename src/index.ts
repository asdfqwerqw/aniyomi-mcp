#!/usr/bin/env node
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { AniyomiClient } from "./aniyomiClient.js";
import {
  fetchExtensionRepoCatalog,
  filterCatalogSources,
  normalizeRepoIndexUrl,
} from "./repoCatalog.js";

const aniyomiUrl = process.env.ANIYOMI_API_URL ?? "";
const aniyomiToken = process.env.ANIYOMI_API_TOKEN ?? "";
const envRepoUrls = (process.env.EXTENSION_REPO_URLS ?? "")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);

const client = new AniyomiClient(aniyomiUrl, aniyomiToken);

const sourceIdSchema = z.string().regex(/^-?\d+$/, "sourceId must be a 64-bit integer string");
const dbIdSchema = z.string().regex(/^\d+$/, "ID must be a non-negative integer string");

const server = new McpServer({
  name: "aniyomi-mcp",
  version: "0.2.0",
});

function jsonResult(data: unknown) {
  return {
    content: [
      {
        type: "text" as const,
        text: JSON.stringify(data, null, 2),
      },
    ],
  };
}

function errorResult(error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  return {
    isError: true,
    content: [
      {
        type: "text" as const,
        text: `Error: ${message}`,
      },
    ],
  };
}

async function mapWithConcurrency<T, R>(
  items: T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let nextIndex = 0;

  async function runWorker() {
    while (true) {
      const idx = nextIndex++;
      if (idx >= items.length) break;
      results[idx] = await worker(items[idx], idx);
    }
  }

  const workers = Array.from({ length: Math.min(concurrency, items.length) }, () => runWorker());
  await Promise.all(workers);
  return results;
}

server.tool(
  "aniyomi_health",
  "Check connectivity to the phone's Aniyomi built-in Local HTTP API server and get library/source/repo counts.",
  {},
  async () => {
    try {
      return jsonResult(await client.health());
    } catch (error) {
      return errorResult(error);
    }
  },
);

server.tool(
  "list_categories",
  "List all manga categories configured in Aniyomi.",
  {},
  async () => {
    try {
      return jsonResult(await client.categories());
    } catch (error) {
      return errorResult(error);
    }
  },
);

server.tool(
  "list_library_manga",
  "List or search manga saved in the user's Aniyomi phone library in real time.",
  {
    query: z.string().optional().describe("Filter by title, author, artist, or genre"),
    categoryId: dbIdSchema.optional().describe("Filter by category ID (string)"),
    sourceId: sourceIdSchema.optional().describe("Filter by 64-bit source ID (string)"),
    unreadOnly: z.boolean().optional().describe("Only return manga with unread chapters"),
    limit: z.number().int().min(1).max(1000).optional().default(100),
    offset: z.number().int().min(0).optional().default(0),
  },
  async ({ query, categoryId, sourceId, unreadOnly, limit, offset }) => {
    try {
      return jsonResult(
        await client.library({
          q: query,
          categoryId,
          sourceId,
          unreadOnly,
          limit,
          offset,
        }),
      );
    } catch (error) {
      return errorResult(error);
    }
  },
);

server.tool(
  "get_taste_profile",
  "Analyze the user's Aniyomi manga library to summarize top genres/tags weighted by reading progress, favorite authors, and source distribution.",
  {
    limit: z.number().int().min(1).max(100).optional().default(30),
  },
  async ({ limit }) => {
    try {
      return jsonResult(await client.tasteProfile(limit));
    } catch (error) {
      return errorResult(error);
    }
  },
);

server.tool(
  "get_manga_detail",
  "Get full details and chapter list for a specific manga in the Aniyomi library.",
  {
    mangaId: dbIdSchema.describe("Aniyomi library manga ID (string)"),
  },
  async ({ mangaId }) => {
    try {
      return jsonResult(await client.mangaDetail(mangaId));
    } catch (error) {
      return errorResult(error);
    }
  },
);

server.tool(
  "get_reading_history",
  "Get recent manga reading history from Aniyomi.",
  {
    query: z.string().optional().describe("Optional title filter"),
    limit: z.number().int().min(1).max(500).optional().default(50),
  },
  async ({ query, limit }) => {
    try {
      return jsonResult(await client.history({ q: query, limit }));
    } catch (error) {
      return errorResult(error);
    }
  },
);

server.tool(
  "list_read_lists",
  "List all custom Read Lists (ordered groups of manga from #1863) configured in Aniyomi.",
  {},
  async () => {
    try {
      return jsonResult(await client.readLists());
    } catch (error) {
      return errorResult(error);
    }
  },
);

server.tool(
  "get_read_list_detail",
  "Get detailed information and ordered books for a specific Aniyomi Read List.",
  {
    readListId: dbIdSchema.describe("Read List ID (string)"),
  },
  async ({ readListId }) => {
    try {
      return jsonResult(await client.readListDetail(readListId));
    } catch (error) {
      return errorResult(error);
    }
  },
);

server.tool(
  "create_read_list",
  "Create a new Read List (#1863) in Aniyomi with an ordered list of library manga IDs. Requires 'Allow write API (MCP)' enabled in Aniyomi Advanced Settings.",
  {
    name: z.string().trim().min(1).describe("Read List display name"),
    mangaIds: z.array(dbIdSchema).min(1).describe("Ordered array of library manga IDs (strings) to include"),
    color: z.number().int().min(-2147483648).max(2147483647).optional().describe("Optional 32-bit signed ARGB stripe color integer (e.g. -11751600)"),
  },
  async ({ name, mangaIds, color }) => {
    try {
      return jsonResult(await client.createReadList(name, mangaIds, color));
    } catch (error) {
      return errorResult(error);
    }
  },
);

server.tool(
  "add_mangas_to_read_list",
  "Append one or more library manga IDs to an existing Aniyomi Read List. Requires 'Allow write API (MCP)' enabled.",
  {
    readListId: dbIdSchema.describe("Target Read List ID (string)"),
    mangaIds: z.array(dbIdSchema).min(1).describe("Library manga IDs (strings) to add"),
  },
  async ({ readListId, mangaIds }) => {
    try {
      return jsonResult(await client.addMangasToReadList(readListId, mangaIds));
    } catch (error) {
      return errorResult(error);
    }
  },
);

server.tool(
  "reorder_read_list",
  "Reorder the books inside an existing Aniyomi Read List by providing the full ordered array of manga IDs. Requires 'Allow write API (MCP)' enabled.",
  {
    readListId: dbIdSchema.describe("Target Read List ID (string)"),
    orderedMangaIds: z.array(dbIdSchema).min(1).describe("Complete ordered list of manga IDs (strings) in the Read List"),
  },
  async ({ readListId, orderedMangaIds }) => {
    try {
      return jsonResult(await client.reorderReadList(readListId, orderedMangaIds));
    } catch (error) {
      return errorResult(error);
    }
  },
);

server.tool(
  "update_read_list",
  "Rename an existing Aniyomi Read List and/or change its stripe color. Requires 'Allow write API (MCP)' enabled.",
  {
    readListId: dbIdSchema.describe("Target Read List ID (string)"),
    name: z.string().trim().min(1).optional().describe("New Read List name"),
    color: z.number().int().min(-2147483648).max(2147483647).optional().describe("New 32-bit signed ARGB stripe color integer"),
  },
  async ({ readListId, name, color }) => {
    try {
      if (name === undefined && color === undefined) {
        throw new Error("At least one of 'name' or 'color' must be provided.");
      }
      return jsonResult(await client.updateReadList(readListId, { name, color }));
    } catch (error) {
      return errorResult(error);
    }
  },
);

server.tool(
  "remove_manga_from_read_list",
  "Remove a single manga from an Aniyomi Read List (does not delete the manga from the library). Requires 'Allow write API (MCP)' enabled.",
  {
    readListId: dbIdSchema.describe("Target Read List ID (string)"),
    mangaId: dbIdSchema.describe("Library manga ID (string) to remove"),
  },
  async ({ readListId, mangaId }) => {
    try {
      return jsonResult(await client.removeMangaFromReadList(readListId, mangaId));
    } catch (error) {
      return errorResult(error);
    }
  },
);

server.tool(
  "delete_read_list",
  "Delete an Aniyomi Read List (member manga remain in the library). Requires 'Allow write API (MCP)' enabled.",
  {
    readListId: dbIdSchema.describe("Read List ID (string) to delete"),
  },
  async ({ readListId }) => {
    try {
      return jsonResult(await client.deleteReadList(readListId));
    } catch (error) {
      return errorResult(error);
    }
  },
);

server.tool(
  "set_manga_categories",
  "Assign the category IDs for a library manga in Aniyomi (replaces its current categories; empty array moves it to Default). Requires 'Allow write API (MCP)' enabled.",
  {
    mangaId: dbIdSchema.describe("Library manga ID (string)"),
    categoryIds: z.array(dbIdSchema).describe("Category IDs (strings) to assign to this manga"),
  },
  async ({ mangaId, categoryIds }) => {
    try {
      return jsonResult(await client.setMangaCategories(mangaId, categoryIds));
    } catch (error) {
      return errorResult(error);
    }
  },
);

server.tool(
  "add_source_manga_to_library",
  "Add a manga from an installed external source directly into the user's Aniyomi library (fetches metadata & chapters, marks favorite, and optionally assigns categories and/or adds to a Read List). Requires 'Allow write API (MCP)' enabled.",
  {
    sourceId: sourceIdSchema.describe("64-bit source ID from list_installed_sources"),
    mangaUrl: z.string().trim().min(1).describe("Relative or source-matching absolute manga URL returned by search/popular/latest"),
    title: z.string().trim().min(1).optional().describe("Optional fallback title if source details omit it"),
    categoryIds: z.array(dbIdSchema).optional().describe("Optional category IDs (strings) to assign immediately"),
    readListId: dbIdSchema.optional().describe("Optional Read List ID (string) to also add this manga to"),
  },
  async ({ sourceId, mangaUrl, title, categoryIds, readListId }) => {
    try {
      return jsonResult(
        await client.addSourceMangaToLibrary({
          sourceId,
          mangaUrl,
          ...(title !== undefined ? { title } : {}),
          ...(categoryIds !== undefined ? { categoryIds } : {}),
          ...(readListId !== undefined ? { readListId } : {}),
        }),
      );
    } catch (error) {
      return errorResult(error);
    }
  },
);

server.tool(
  "list_installed_sources",
  "List manga extension sources currently installed on the user's Aniyomi app.",
  {
    query: z.string().optional().describe("Filter source name"),
    lang: z.string().optional().describe("ISO language code (e.g. ko, en, ja, all)"),
  },
  async ({ query, lang }) => {
    try {
      return jsonResult(await client.sources({ q: query, lang }));
    } catch (error) {
      return errorResult(error);
    }
  },
);

server.tool(
  "get_source_filters",
  "Inspect available search filters (tags, genres, checkboxes, tri-state filters, sort options) for an installed Aniyomi manga source.",
  {
    sourceId: sourceIdSchema.describe("64-bit source ID from list_installed_sources"),
  },
  async ({ sourceId }) => {
    try {
      return jsonResult(await client.sourceFilters(sourceId));
    } catch (error) {
      return errorResult(error);
    }
  },
);

server.tool(
  "search_source_manga",
  "Search for manga using a specific installed Aniyomi manga source, supporting keyword search and/or tag include/exclude filters.",
  {
    sourceId: sourceIdSchema.describe("64-bit source ID from list_installed_sources"),
    query: z.string().optional().describe("Optional search keyword"),
    includeTags: z.array(z.string()).optional().describe("Tag/genre names to include (matched against source filters)"),
    excludeTags: z.array(z.string()).optional().describe("Tag/genre names to exclude (matched against TriState filters)"),
    page: z.number().int().min(1).optional().default(1),
  },
  async ({ sourceId, query, includeTags, excludeTags, page }) => {
    try {
      const hasQuery = Boolean(query && query.trim().length > 0);
      const hasInclude = Boolean(includeTags && includeTags.length > 0);
      const hasExclude = Boolean(excludeTags && excludeTags.length > 0);
      if (!hasQuery && !hasInclude && !hasExclude) {
        throw new Error("At least one of 'query', 'includeTags', or 'excludeTags' must be provided.");
      }
      return jsonResult(
        await client.searchSource(sourceId, {
          query: query?.trim() || undefined,
          includeTags,
          excludeTags,
          page,
        }),
      );
    } catch (error) {
      return errorResult(error);
    }
  },
);

server.tool(
  "get_source_manga_details",
  "Fetch full metadata (all tags/genres, synopsis, author, artist, status) for a manga from an installed source using its URL.",
  {
    sourceId: sourceIdSchema.describe("64-bit source ID from list_installed_sources"),
    mangaUrl: z.string().min(1).describe("Relative or source-matching absolute manga URL returned by search/popular/latest"),
  },
  async ({ sourceId, mangaUrl }) => {
    try {
      return jsonResult(await client.sourceMangaDetails(sourceId, mangaUrl));
    } catch (error) {
      return errorResult(error);
    }
  },
);

server.tool(
  "search_all_sources_manga",
  "Search across multiple installed Aniyomi manga sources with bounded concurrency. Supports keyword and/or tag filtering.",
  {
    query: z.string().optional().describe("Optional search keyword"),
    includeTags: z.array(z.string()).optional().describe("Optional tag/genre names to include"),
    excludeTags: z.array(z.string()).optional().describe("Optional tag/genre names to exclude"),
    lang: z.string().optional().describe("Optional language filter (e.g. ko, en, ja)"),
    sourceQuery: z.string().optional().describe("Optional substring filter on source name"),
    sourceIds: z.array(sourceIdSchema).optional().describe("Optional explicit list of 64-bit source IDs to query"),
    maxSources: z.number().int().min(1).max(20).optional().default(5),
    page: z.number().int().min(1).optional().default(1),
  },
  async ({ query, includeTags, excludeTags, lang, sourceQuery, sourceIds, maxSources, page }) => {
    try {
      const hasQuery = Boolean(query && query.trim().length > 0);
      const hasInclude = Boolean(includeTags && includeTags.length > 0);
      const hasExclude = Boolean(excludeTags && excludeTags.length > 0);
      if (!hasQuery && !hasInclude && !hasExclude) {
        throw new Error("At least one of 'query', 'includeTags', or 'excludeTags' must be provided.");
      }

      const allSources = await client.sources({ q: sourceQuery, lang });
      let onlineSources = allSources.filter((s) => s.isOnline);
      if (sourceIds && sourceIds.length > 0) {
        const allowSet = new Set(sourceIds);
        onlineSources = onlineSources.filter((s) => allowSet.has(s.id));
      }

      const totalAvailableSources = onlineSources.length;
      const targetSources = onlineSources.slice(0, maxSources);
      const skippedSourceCount = Math.max(0, totalAvailableSources - targetSources.length);

      const results = await mapWithConcurrency(targetSources, 4, async (src) => {
        try {
          return await client.searchSource(src.id, {
            query: query?.trim() || undefined,
            includeTags,
            excludeTags,
            page,
          });
        } catch (err) {
          return {
            sourceId: src.id,
            sourceName: src.name,
            page,
            hasNextPage: false,
            results: [],
            error: err instanceof Error ? err.message : String(err),
          };
        }
      });

      return jsonResult({
        query: query ?? "",
        totalAvailableSources,
        queriedSourceCount: targetSources.length,
        skippedSourceCount,
        sources: results,
      });
    } catch (error) {
      return errorResult(error);
    }
  },
);

server.tool(
  "get_source_popular_manga",
  "Fetch popular manga from an installed Aniyomi manga source.",
  {
    sourceId: sourceIdSchema.describe("64-bit source ID from list_installed_sources"),
    page: z.number().int().min(1).optional().default(1),
  },
  async ({ sourceId, page }) => {
    try {
      return jsonResult(await client.popularSource(sourceId, page));
    } catch (error) {
      return errorResult(error);
    }
  },
);

server.tool(
  "get_source_latest_manga",
  "Fetch latest updated manga from an installed Aniyomi manga source.",
  {
    sourceId: sourceIdSchema.describe("64-bit source ID from list_installed_sources"),
    page: z.number().int().min(1).optional().default(1),
  },
  async ({ sourceId, page }) => {
    try {
      return jsonResult(await client.latestSource(sourceId, page));
    } catch (error) {
      return errorResult(error);
    }
  },
);

server.tool(
  "list_extension_repos",
  "List Mihon/Aniyomi manga extension repositories configured in Aniyomi and EXTENSION_REPO_URLS (with offline fallback).",
  {},
  async () => {
    try {
      let aniyomiRepos: Awaited<ReturnType<AniyomiClient["repos"]>> = [];
      let warning: string | undefined;

      if (client.isConfigured) {
        try {
          aniyomiRepos = await client.repos();
        } catch (err) {
          warning = `Aniyomi unreachable (${err instanceof Error ? err.message : String(err)}); returning EXTENSION_REPO_URLS fallback.`;
        }
      }

      const seen = new Set(aniyomiRepos.map((r) => normalizeRepoIndexUrl(r.baseUrl)));
      const extra = envRepoUrls
        .filter((u) => {
          const norm = normalizeRepoIndexUrl(u);
          if (seen.has(norm)) return false;
          seen.add(norm);
          return true;
        })
        .map((baseUrl) => ({
          baseUrl,
          name: baseUrl,
          shortName: null,
          website: baseUrl,
          signingKeyFingerprint: "",
        }));

      return jsonResult({
        repos: [...aniyomiRepos, ...extra],
        ...(warning ? { warning } : {}),
      });
    } catch (error) {
      return errorResult(error);
    }
  },
);

server.tool(
  "search_extension_repo_catalog",
  "Search Mihon/Aniyomi extension repository index.min.json catalogs to discover available manga extensions/sources.",
  {
    repoUrl: z.string().optional().describe("Specific repo base URL or index.min.json URL. If omitted, queries Aniyomi's configured repos + EXTENSION_REPO_URLS."),
    query: z.string().optional().describe("Filter by extension name, source name, or site URL"),
    lang: z.string().optional().describe("Filter by language code (e.g. ko, en, ja, all)"),
    includeNsfw: z.boolean().optional().default(true),
    limit: z.number().int().min(1).max(200).optional().default(50),
  },
  async ({ repoUrl, query, lang, includeNsfw, limit }) => {
    try {
      const normalizedSeen = new Set<string>();
      const targetUrls: string[] = [];

      const addRepo = (url: string) => {
        const norm = normalizeRepoIndexUrl(url);
        if (!normalizedSeen.has(norm)) {
          normalizedSeen.add(norm);
          targetUrls.push(norm);
        }
      };

      if (repoUrl) {
        addRepo(repoUrl);
      } else {
        if (client.isConfigured) {
          try {
            const aniyomiRepos = await client.repos();
            for (const r of aniyomiRepos) addRepo(r.baseUrl);
          } catch {
            // Fall back to envRepoUrls if Aniyomi is temporarily unreachable
          }
        }
        for (const u of envRepoUrls) addRepo(u);
      }

      if (targetUrls.length === 0) {
        throw new Error(
          "No extension repo URLs found. Pass repoUrl, set EXTENSION_REPO_URLS, or connect ANIYOMI_API_URL.",
        );
      }

      const settled = await Promise.allSettled(
        targetUrls.map(async (url) => {
          const entries = await fetchExtensionRepoCatalog(url);
          return filterCatalogSources(url, entries, { query, lang, includeNsfw, limit });
        }),
      );

      const matches = [];
      let totalMatches = 0;
      const errors = [];
      for (let i = 0; i < settled.length; i++) {
        const res = settled[i];
        if (res.status === "fulfilled") {
          totalMatches += res.value.totalMatches;
          for (const item of res.value.matches) {
            if (matches.length < limit) matches.push(item);
          }
        } else {
          errors.push({
            repoUrl: targetUrls[i],
            error: res.reason instanceof Error ? res.reason.message : String(res.reason),
          });
        }
      }

      return jsonResult({
        queriedRepos: targetUrls,
        returnedCount: matches.length,
        totalMatches,
        truncated: totalMatches > matches.length,
        matches,
        errors,
      });
    } catch (error) {
      return errorResult(error);
    }
  },
);

async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch((err) => {
  console.error("Fatal error starting aniyomi-mcp:", err);
  process.exit(1);
});
