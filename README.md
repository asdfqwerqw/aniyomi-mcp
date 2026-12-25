# aniyomi-mcp

Model Context Protocol (MCP) server for:
- Real-time access to your phone's custom **Aniyomi** library, categories, chapters, and reading history
- Real-time manga search / popular / latest browsing through your Aniyomi app's installed manga extensions
- Discovering manga extensions & sources from Mihon / Aniyomi extension repositories (`index.min.json`)

## Prerequisites

1. Install the custom Aniyomi fork (`asdfqwerqw/aniyomi`) with the built-in Local HTTP API server.
2. In Aniyomi, go to **Settings → Advanced → Local API server (MCP)** and turn on **Enable local HTTP API server**.
3. Note the LAN/Tailscale URL shown under the switch (e.g. `http://192.168.0.10:8765`) and optionally configure an **API auth token**.

## Build

```bash
npm install
npm run build
```

## MCP Client Configuration

Example for Claude Desktop / Cursor / Antigravity MCP config:

```json
{
  "mcpServers": {
    "aniyomi": {
      "command": "node",
      "args": ["/path/to/aniyomi-mcp/dist/index.js"],
      "env": {
        "ANIYOMI_API_URL": "http://192.168.0.10:8765",
        "ANIYOMI_API_TOKEN": "your-optional-token",
        "EXTENSION_REPO_URLS": "https://raw.githubusercontent.com/keiyoushi/extensions/repo/index.min.json"
      }
    }
  }
}
```

## Available Tools

- `aniyomi_health`: Check connection & library/source/repo counts
- `list_categories`: List manga categories
- `list_library_manga`: Search/filter saved manga in your phone library
- `get_manga_detail`: Get manga metadata and full chapter list
- `get_reading_history`: Get recent manga reading history
- `list_installed_sources`: List installed manga extension sources on your phone
- `search_source_manga`: Search manga on a specific installed source
- `search_all_sources_manga`: Search across multiple installed sources at once
- `get_source_popular_manga`: Browse popular manga on a source
- `get_source_latest_manga`: Browse latest updates on a source
- `list_extension_repos`: List configured extension repos
- `search_extension_repo_catalog`: Search `index.min.json` catalogs from Mihon/Aniyomi extension repos
