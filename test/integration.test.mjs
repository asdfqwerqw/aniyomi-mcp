import assert from "node:assert/strict";
import http from "node:http";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const LARGE_SOURCE_ID = "9223372036854775801"; // Exceeds Number.MAX_SAFE_INTEGER
const EXPECTED_TOKEN = "test-secret-token-1234";

function createMockAniyomiServer() {
  return http.createServer((req, res) => {
    const auth = req.headers.authorization;
    if (auth !== `Bearer ${EXPECTED_TOKEN}`) {
      res.writeHead(401, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "Unauthorized" }));
      return;
    }

    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    res.setHeader("Content-Type", "application/json");

    if (url.pathname === "/api/health") {
      res.end(
        JSON.stringify({
          status: "ok",
          app: "Aniyomi",
          version: "0.17.1-custom",
          port: 8765,
          libraryCount: 2,
          sourceCount: 1,
          repoCount: 1,
        }),
      );
      return;
    }

    if (url.pathname === "/api/library/taste-profile") {
      res.end(
        JSON.stringify({
          totalLibraryManga: 2,
          startedMangaCount: 2,
          completedReadMangaCount: 1,
          totalReadChapters: 45,
          topTags: [{ tag: "Action", mangaCount: 2, totalReadChapters: 45, score: 4.5 }],
          topAuthors: [{ name: "Author A", mangaCount: 1, totalReadChapters: 30 }],
          topSources: { "Test Source": 2 },
        }),
      );
      return;
    }

    if (url.pathname === "/api/sources") {
      res.end(
        JSON.stringify([
          {
            id: LARGE_SOURCE_ID,
            name: "Test Source",
            lang: "ko",
            supportsLatest: true,
            isOnline: true,
          },
        ]),
      );
      return;
    }

    if (url.pathname === `/api/sources/${LARGE_SOURCE_ID}/filters`) {
      res.end(
        JSON.stringify({
          sourceId: LARGE_SOURCE_ID,
          sourceName: "Test Source",
          filters: [
            {
              type: "group",
              name: "Genres",
              children: [
                { type: "tristate", name: "Action", state: "ignore" },
                { type: "tristate", name: "Horror", state: "ignore" },
              ],
            },
          ],
        }),
      );
      return;
    }

    if (url.pathname === `/api/sources/${LARGE_SOURCE_ID}/search`) {
      const includeTags = (url.searchParams.get("includeTags") ?? "").split(",").filter(Boolean);
      const excludeTags = (url.searchParams.get("excludeTags") ?? "").split(",").filter(Boolean);
      res.end(
        JSON.stringify({
          sourceId: LARGE_SOURCE_ID,
          sourceName: "Test Source",
          page: Number(url.searchParams.get("page") ?? "1"),
          hasNextPage: false,
          appliedIncludeTags: includeTags,
          appliedExcludeTags: excludeTags,
          results: [
            {
              title: "Matched Manga",
              url: "/manga/matched-1",
              author: "Author A",
              artist: null,
              description: null,
              genres: ["Action"],
              status: 1,
              thumbnailUrl: null,
              initialized: false,
            },
          ],
        }),
      );
      return;
    }

    if (url.pathname === `/api/sources/${LARGE_SOURCE_ID}/manga`) {
      res.end(
        JSON.stringify({
          sourceId: LARGE_SOURCE_ID,
          sourceName: "Test Source",
          manga: {
            title: "Matched Manga",
            url: url.searchParams.get("url") ?? "",
            author: "Author A",
            artist: "Artist A",
            description: "Full synopsis here",
            genres: ["Action", "Fantasy", "Adventure"],
            status: 1,
            thumbnailUrl: "https://example.com/cover.jpg",
            initialized: true,
          },
        }),
      );
      return;
    }

    if (url.pathname === "/api/readlists") {
      res.end(
        JSON.stringify([
          {
            id: "1",
            name: "Doujin Volume Set",
            color: -11751600,
            itemCount: 2,
            totalUnreadCount: 3,
            categoryIds: ["0", "1"],
            items: [],
          },
        ]),
      );
      return;
    }

    if (url.pathname === "/api/repos") {
      res.end(
        JSON.stringify([
          {
            baseUrl: "https://raw.githubusercontent.com/keiyoushi/extensions/repo",
            name: "Keiyoushi",
            shortName: "Keiyoushi",
            website: "https://keiyoushi.github.io",
            signingKeyFingerprint: "abc",
          },
        ]),
      );
      return;
    }

    res.writeHead(404);
    res.end(JSON.stringify({ error: `Not found: ${url.pathname}` }));
  });
}

async function main() {
  const mockServer = createMockAniyomiServer();
  await new Promise((resolve) => mockServer.listen(0, "127.0.0.1", resolve));
  const address = mockServer.address();
  const baseUrl = `http://127.0.0.1:${address.port}`;

  const transport = new StdioClientTransport({
    command: "node",
    args: ["dist/index.js"],
    env: {
      ...process.env,
      ANIYOMI_API_URL: baseUrl,
      ANIYOMI_API_TOKEN: EXPECTED_TOKEN,
      EXTENSION_REPO_URLS: "https://raw.githubusercontent.com/keiyoushi/extensions/repo/index.min.json",
    },
  });

  const mcpClient = new Client({ name: "aniyomi-mcp-test", version: "1.0.0" });
  await mcpClient.connect(transport);

  try {
    const toolsList = await mcpClient.listTools();
    assert.equal(toolsList.tools.length, 17, "Expected 17 MCP tools");

    const callJson = async (name, args = {}) => {
      const res = await mcpClient.callTool({ name, arguments: args });
      assert.notEqual(res.isError, true, `Tool ${name} failed: ${JSON.stringify(res.content)}`);
      return JSON.parse(res.content[0].text);
    };

    const health = await callJson("aniyomi_health");
    assert.equal(health.status, "ok");

    const sources = await callJson("list_installed_sources");
    assert.equal(sources[0].id, LARGE_SOURCE_ID, "63-bit sourceId precision must be preserved");

    const filters = await callJson("get_source_filters", { sourceId: LARGE_SOURCE_ID });
    assert.equal(filters.sourceId, LARGE_SOURCE_ID);

    // Tag-only search (no keyword query)
    const tagSearch = await callJson("search_source_manga", {
      sourceId: LARGE_SOURCE_ID,
      includeTags: ["Action"],
      excludeTags: ["Horror"],
    });
    assert.deepEqual(tagSearch.appliedIncludeTags, ["Action"]);
    assert.deepEqual(tagSearch.appliedExcludeTags, ["Horror"]);

    const details = await callJson("get_source_manga_details", {
      sourceId: LARGE_SOURCE_ID,
      mangaUrl: "/manga/matched-1",
    });
    assert.deepEqual(details.manga.genres, ["Action", "Fantasy", "Adventure"]);

    const taste = await callJson("get_taste_profile");
    assert.equal(taste.topTags[0].tag, "Action");

    const readLists = await callJson("list_read_lists");
    assert.equal(readLists[0].name, "Doujin Volume Set");

    // Verify normalized URL deduplication between /api/repos and EXTENSION_REPO_URLS
    const repos = await callJson("list_extension_repos");
    assert.equal(repos.repos.length, 1, "Duplicate repo URL with/without index.min.json must be deduplicated");

    // Verify SSRF guard blocks localhost repoUrl
    const ssrfRes = await callJson("search_extension_repo_catalog", {
      repoUrl: "http://127.0.0.1:8765/index.min.json",
    });
    assert.equal(ssrfRes.errors.length, 1, "Private/localhost repoUrl must be blocked by SSRF guard");
    assert.match(ssrfRes.errors[0].error, /Blocked/);

    console.log("ALL INTEGRATION TESTS PASSED (17 tools, 63-bit IDs, tag search, taste profile, dedup, SSRF guard)");
  } finally {
    await mcpClient.close();
    mockServer.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
