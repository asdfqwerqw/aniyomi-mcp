import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import dgram from "node:dgram";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const execFileAsync = promisify(execFile);

const LARGE_SOURCE_ID = "9223372036854775801"; // Exceeds Number.MAX_SAFE_INTEGER
const EXPECTED_TOKEN = "test-secret-token-1234";
const EXPECTED_PAIR_CODE = "482913";

function createMockAniyomiServer(state) {
  return http.createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    res.setHeader("Content-Type", "application/json");

    if (req.method === "POST" && url.pathname === "/api/pair") {
      const chunks = [];
      req.on("data", (c) => chunks.push(c));
      req.on("end", () => {
        const body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
        if (body.code === EXPECTED_PAIR_CODE) {
          res.end(JSON.stringify({ token: EXPECTED_TOKEN, port: state.port }));
        } else {
          res.writeHead(401);
          res.end(JSON.stringify({ error: "Invalid or expired pairing code" }));
        }
      });
      return;
    }

    const auth = req.headers.authorization;
    if (auth !== `Bearer ${EXPECTED_TOKEN}`) {
      res.writeHead(401, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "Unauthorized" }));
      return;
    }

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

    if (url.pathname === "/api/readlists" && req.method === "GET") {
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

    if (req.method === "POST" || req.method === "PUT" || req.method === "DELETE") {
      if (!state.allowWrite) {
        res.writeHead(403);
        res.end(JSON.stringify({ error: "Write API is disabled in Aniyomi settings" }));
        return;
      }

      const chunks = [];
      req.on("data", (chunk) => chunks.push(chunk));
      req.on("end", () => {
        const raw = Buffer.concat(chunks).toString("utf8");
        const body = raw ? JSON.parse(raw) : {};

        if (req.method === "POST" && url.pathname === "/api/readlists") {
          state.lastRequest = { method: req.method, path: url.pathname, body };
          res.writeHead(201);
          res.end(JSON.stringify({ ok: true, id: "42", message: "Read List created" }));
          return;
        }
        if (req.method === "POST" && url.pathname === "/api/readlists/42/items") {
          state.lastRequest = { method: req.method, path: url.pathname, body };
          res.end(JSON.stringify({ ok: true, id: "42", message: "Added 2 manga(s) to Read List" }));
          return;
        }
        if (req.method === "PUT" && url.pathname === "/api/readlists/42/order") {
          state.lastRequest = { method: req.method, path: url.pathname, body };
          res.end(JSON.stringify({ ok: true, id: "42", message: "Read List reordered" }));
          return;
        }
        if (req.method === "PUT" && url.pathname === "/api/readlists/42") {
          state.lastRequest = { method: req.method, path: url.pathname, body };
          res.end(JSON.stringify({ ok: true, id: "42", message: "Read List updated" }));
          return;
        }
        if (req.method === "DELETE" && url.pathname === "/api/readlists/42/items/101") {
          state.lastRequest = { method: req.method, path: url.pathname, body };
          res.end(JSON.stringify({ ok: true, id: "42", message: "Manga removed from Read List" }));
          return;
        }
        if (req.method === "DELETE" && url.pathname === "/api/readlists/42") {
          state.lastRequest = { method: req.method, path: url.pathname, body };
          res.end(JSON.stringify({ ok: true, id: "42", message: "Read List deleted" }));
          return;
        }
        if (req.method === "PUT" && url.pathname === "/api/library/101/categories") {
          state.lastRequest = { method: req.method, path: url.pathname, body };
          res.end(JSON.stringify({ ok: true, id: "101", message: "Categories updated" }));
          return;
        }
        if (req.method === "POST" && url.pathname === "/api/library") {
          state.lastRequest = { method: req.method, path: url.pathname, body };
          res.writeHead(201);
          res.end(JSON.stringify({ ok: true, id: "999", message: "Added to library (12 chapters)" }));
          return;
        }

        res.writeHead(404);
        res.end(JSON.stringify({ error: `Not found: ${req.method} ${url.pathname}` }));
      });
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
  const mockState = { allowWrite: false, lastRequest: null };
  const mockServer = createMockAniyomiServer(mockState);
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
    assert.equal(toolsList.tools.length, 25, "Expected 25 MCP tools");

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

    // Verify 403 propagation when write API is disabled
    const blockedRes = await mcpClient.callTool({
      name: "create_read_list",
      arguments: { name: "Blocked List", mangaIds: ["101"] },
    });
    assert.equal(blockedRes.isError, true, "Write tool must fail with 403 when write API is disabled");
    assert.match(blockedRes.content[0].text, /403/);

    // Enable write API and test all 8 write tools
    mockState.allowWrite = true;

    const addedToLib = await callJson("add_source_manga_to_library", {
      sourceId: LARGE_SOURCE_ID,
      mangaUrl: "/manga/matched-1",
      title: "테스트 한글 작품",
      categoryIds: ["1"],
      readListId: "42",
    });
    assert.equal(addedToLib.ok, true);
    assert.equal(addedToLib.id, "999");
    assert.deepEqual(mockState.lastRequest.body, {
      sourceId: LARGE_SOURCE_ID,
      mangaUrl: "/manga/matched-1",
      title: "테스트 한글 작품",
      categoryIds: ["1"],
      readListId: "42",
    });

    const created = await callJson("create_read_list", {
      name: "Auto Series",
      mangaIds: ["101", "102"],
      color: -11751600,
    });
    assert.equal(created.ok, true);
    assert.equal(created.id, "42");
    assert.deepEqual(mockState.lastRequest.body, {
      name: "Auto Series",
      mangaIds: ["101", "102"],
      color: -11751600,
    });

    const added = await callJson("add_mangas_to_read_list", {
      readListId: "42",
      mangaIds: ["103", "104"],
    });
    assert.equal(added.ok, true);
    assert.deepEqual(mockState.lastRequest.body, { mangaIds: ["103", "104"] });

    const reordered = await callJson("reorder_read_list", {
      readListId: "42",
      orderedMangaIds: ["104", "103", "102", "101"],
    });
    assert.equal(reordered.ok, true);
    assert.deepEqual(mockState.lastRequest.body, { orderedMangaIds: ["104", "103", "102", "101"] });

    const updated = await callJson("update_read_list", {
      readListId: "42",
      name: "Auto Series (Renamed)",
    });
    assert.equal(updated.ok, true);
    assert.deepEqual(mockState.lastRequest.body, { name: "Auto Series (Renamed)" });

    const removed = await callJson("remove_manga_from_read_list", {
      readListId: "42",
      mangaId: "101",
    });
    assert.equal(removed.ok, true);

    const catUpdated = await callJson("set_manga_categories", {
      mangaId: "101",
      categoryIds: ["1", "2"],
    });
    assert.equal(catUpdated.ok, true);
    assert.deepEqual(mockState.lastRequest.body, { categoryIds: ["1", "2"] });

    const deleted = await callJson("delete_read_list", { readListId: "42" });
    assert.equal(deleted.ok, true);

    // Verify normalized URL deduplication between /api/repos and EXTENSION_REPO_URLS
    const repos = await callJson("list_extension_repos");
    assert.equal(repos.repos.length, 1, "Duplicate repo URL with/without index.min.json must be deduplicated");

    // Verify SSRF guard blocks localhost repoUrl
    const ssrfRes = await callJson("search_extension_repo_catalog", {
      repoUrl: "http://127.0.0.1:8765/index.min.json",
    });
    assert.equal(ssrfRes.errors.length, 1, "Private/localhost repoUrl must be blocked by SSRF guard");
    assert.match(ssrfRes.errors[0].error, /Blocked/);

    // Verify 6-digit pairing CLI (dist/pair.js) with UDP LAN discovery + POST /api/pair exchange
    const udpResponder = dgram.createSocket("udp4");
    await new Promise((resolve) => udpResponder.bind(0, "127.0.0.1", resolve));
    const discoveryPort = udpResponder.address().port;
    udpResponder.on("message", (msg, rinfo) => {
      if (msg.toString("utf8").trim() === "ANIYOMI_MCP_DISCOVER") {
        const reply = Buffer.from(JSON.stringify({ app: "Aniyomi", port: address.port }), "utf8");
        udpResponder.send(reply, rinfo.port, rinfo.address);
      }
    });

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "aniyomi-pair-test-"));
    const tmpConfig = path.join(tmpDir, "mcp_config.json");
    fs.writeFileSync(
      tmpConfig,
      JSON.stringify({ mcpServers: { existingServer: { command: "echo", args: ["hi"] } } }, null, 2),
      "utf8",
    );
    try {
      const { stdout: pairOutput } = await execFileAsync("node", ["dist/pair.js", EXPECTED_PAIR_CODE], {
        env: {
          ...process.env,
          MCP_CONFIG_PATH: tmpConfig,
          ANIYOMI_DISCOVERY_PORT: String(discoveryPort),
          ANIYOMI_DISCOVERY_HOST: "127.0.0.1",
        },
      });
      assert.match(pairOutput, /Paired & connected to Aniyomi/);
      const writtenConfig = JSON.parse(fs.readFileSync(tmpConfig, "utf8"));
      assert.ok(writtenConfig.mcpServers.existingServer, "Existing MCP servers must be preserved");
      assert.equal(writtenConfig.mcpServers.aniyomi.env.ANIYOMI_API_URL, baseUrl);
      assert.equal(writtenConfig.mcpServers.aniyomi.env.ANIYOMI_API_TOKEN, EXPECTED_TOKEN);
    } finally {
      udpResponder.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }

    console.log(
      "ALL INTEGRATION TESTS PASSED (24 tools, 63-bit IDs, tag search, taste profile, 7 write tools + 403 guard, 6-digit UDP pair CLI, dedup, SSRF guard)",
    );
  } finally {
    await mcpClient.close();
    mockServer.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
