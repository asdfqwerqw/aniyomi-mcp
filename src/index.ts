#!/usr/bin/env node
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { AniyomiClient } from "./aniyomiClient.js";
import { fetchExtensionRepoCatalog, filterCatalogSources } from "./repoCatalog.js";

const aniyomiUrl = process.env.ANIYOMI_API_URL ?? "";
const aniyomiToken = process.env.ANIYOMI_API_TOKEN ?? "";
const envRepoUrls = (process.env.EXTENSION_REPO_URLS ?? "")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);

const client = new AniyomiClient(aniyomiUrl, aniyomiToken);

const server = new McpServer({
  name: "aniyomi-mcp",
  version: "0.1.0",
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
    categoryId: z.number().int().optional().describe("Filter by category ID"),
    sourceId: z.number().int().optional().describe("Filter by source ID"),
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
  "get_manga_detail",
  "Get full details and chapter list for a specific manga in the Aniyomi library.",
  {
    mangaId: z.number().int().describe("Aniyomi library manga ID"),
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
  "search_source_manga",
  "Search for manga using a specific installed Aniyomi manga extension source.",
  {
    sourceId: z.number().int().describe("Source ID from list_installed_sources"),
    query: z.string().min(1).describe("Search keyword"),
    page: z.number().int().min(1).optional().default(1),
  },
  async ({ sourceId, query, page }) => {
    try {
      return jsonResult(await client.searchSource(sourceId, query, page));
    } catch (error) {
      return errorResult(error);
    }
  },
);

server.tool(
  "search_all_sources_manga",
  "Search across multiple installed Aniyomi manga extension sources at once to find which sources have a manga.",
  {
    query: z.string().min(1).describe("Search keyword"),
    lang: z.string().optional().describe("Optional language filter (e.g. ko, en, ja)"),
    maxSources: z.number().int().min(1).max(15).optional().default(5).describe("Maximum number of sources to query"),
    page: z.number().int().min(1).optional().default(1),
  },
  async ({ query, lang, maxSources, page }) => {
    try {
      const sources = await client.sources({ lang });
      const onlineSources = sources.filter((s) => s.isOnline).slice(0, maxSources);
      const settled = await Promise.allSettled(
        onlineSources.map((src) => client.searchSource(src.id, query, page)),
      );

      const results = settled.map((res, idx) => {
        const src = onlineSources[idx];
        if (res.status === "fulfilled") {
          return res.value;
        }
        return {
          sourceId: src.id,
          sourceName: src.name,
          page,
          hasNextPage: false,
          results: [],
          error: res.reason instanceof Error ? res.reason.message : String(res.reason),
        };
      });

      return jsonResult({
        query,
        queriedSourceCount: onlineSources.length,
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
    sourceId: z.number().int().describe("Source ID from list_installed_sources"),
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
    sourceId: z.number().int().describe("Source ID from list_installed_sources"),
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
  "List Mihon/Aniyomi manga extension repositories configured in Aniyomi and EXTENSION_REPO_URLS.",
  {},
  async () => {
    try {
      const repos = client.isConfigured ? await client.repos() : [];
      const seen = new Set(repos.map((r) => r.baseUrl));
      const extra = envRepoUrls
        .filter((u) => !seen.has(u))
        .map((baseUrl) => ({
          baseUrl,
          name: baseUrl,
          shortName: null,
          website: baseUrl,
          signingKeyFingerprint: "",
        }));
      return jsonResult([...repos, ...extra]);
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
      const targetUrls: string[] = [];
      if (repoUrl) {
        targetUrls.push(repoUrl);
      } else {
        if (client.isConfigured) {
          try {
            const aniyomiRepos = await client.repos();
            for (const r of aniyomiRepos) targetUrls.push(r.baseUrl);
          } catch {
            // Fall back to envRepoUrls if Aniyomi is temporarily unreachable
          }
        }
        for (const u of envRepoUrls) {
          if (!targetUrls.includes(u)) targetUrls.push(u);
        }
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
      const errors = [];
      for (let i = 0; i < settled.length; i++) {
        const res = settled[i];
        if (res.status === "fulfilled") {
          matches.push(...res.value);
        } else {
          errors.push({
            repoUrl: targetUrls[i],
            error: res.reason instanceof Error ? res.reason.message : String(res.reason),
          });
        }
      }

      return jsonResult({
        queriedRepos: targetUrls,
        totalMatches: matches.length,
        matches: matches.slice(0, limit),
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
