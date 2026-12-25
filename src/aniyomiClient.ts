export interface ApiHealthResponse {
  status: string;
  app: string;
  version: string;
  port: number;
  libraryCount: number;
  sourceCount: number;
  repoCount: number;
}

export interface ApiCategory {
  id: string;
  name: string;
  order: number;
  hidden: boolean;
}

export interface ApiLibraryManga {
  id: string;
  sourceId: string;
  sourceName: string;
  title: string;
  url: string;
  author: string | null;
  artist: string | null;
  description: string | null;
  genres: string[];
  status: number;
  thumbnailUrl: string | null;
  categoryIds: string[];
  totalChapters: number;
  readCount: number;
  unreadCount: number;
  bookmarkCount: number;
  lastRead: number;
  latestUpload: number;
  dateAdded: number;
  favorite: boolean;
}

export interface ApiLibraryResponse {
  total: number;
  items: ApiLibraryManga[];
}

export interface ApiChapter {
  id: string;
  mangaId: string;
  name: string;
  url: string;
  chapterNumber: number;
  scanlator: string | null;
  read: boolean;
  bookmark: boolean;
  lastPageRead: number;
  dateUpload: number;
  dateFetch: number;
  sourceOrder: number;
}

export interface ApiMangaDetailResponse {
  manga: ApiLibraryManga;
  chapters: ApiChapter[];
}

export interface ApiHistoryItem {
  id: string;
  mangaId: string;
  chapterId: string;
  title: string;
  chapterNumber: number;
  readAt: number | null;
  readDuration: number;
  thumbnailUrl: string | null;
}

export interface ApiExtensionRepo {
  baseUrl: string;
  name: string;
  shortName: string | null;
  website: string;
  signingKeyFingerprint: string;
}

export interface ApiMangaSource {
  id: string;
  name: string;
  lang: string;
  supportsLatest: boolean;
  isOnline: boolean;
}

export interface ApiSourceManga {
  title: string;
  url: string;
  author: string | null;
  artist: string | null;
  description: string | null;
  genres: string[];
  status: number;
  thumbnailUrl: string | null;
  initialized: boolean;
}

export interface ApiSourceSearchResponse {
  sourceId: string;
  sourceName: string;
  page: number;
  hasNextPage: boolean;
  appliedIncludeTags?: string[];
  appliedExcludeTags?: string[];
  results: ApiSourceManga[];
}

export interface ApiSourceFilter {
  type: string;
  name: string;
  state?: string | null;
  options?: string[];
  children?: ApiSourceFilter[];
}

export interface ApiSourceFiltersResponse {
  sourceId: string;
  sourceName: string;
  filters: ApiSourceFilter[];
}

export interface ApiSourceMangaDetailResponse {
  sourceId: string;
  sourceName: string;
  manga: ApiSourceManga;
}

export interface ApiTagStat {
  tag: string;
  mangaCount: number;
  totalReadChapters: number;
  score: number;
}

export interface ApiAuthorStat {
  name: string;
  mangaCount: number;
  totalReadChapters: number;
}

export interface ApiTasteProfileResponse {
  totalLibraryManga: number;
  startedMangaCount: number;
  completedReadMangaCount: number;
  totalReadChapters: number;
  topTags: ApiTagStat[];
  topAuthors: ApiAuthorStat[];
  topSources: Record<string, number>;
}

export interface ApiReadListItem {
  mangaId: string;
  sourceId: string;
  title: string;
  position: number;
  unreadCount: number;
  totalChapters: number;
}

export interface ApiReadList {
  id: string;
  name: string;
  color: number;
  itemCount: number;
  totalUnreadCount: number;
  categoryIds: string[];
  items?: ApiReadListItem[];
}

export interface ApiWriteSuccessResponse {
  ok: boolean;
  id?: string | null;
  message?: string | null;
}

export class AniyomiClient {
  private readonly baseUrl: string;
  private readonly token: string;

  constructor(baseUrl: string, token = "") {
    this.baseUrl = baseUrl.replace(/\/+$/, "");
    this.token = token.trim();
  }

  get isConfigured(): boolean {
    return this.baseUrl.length > 0;
  }

  private async request<T>(
    path: string,
    params?: Record<string, string | number | boolean | undefined>,
    method: "GET" | "POST" | "PUT" | "DELETE" = "GET",
    body?: unknown,
  ): Promise<T> {
    if (!this.baseUrl) {
      throw new Error(
        "ANIYOMI_API_URL is not configured. Set it to your phone's Aniyomi Local API URL (e.g. http://192.168.0.10:8765).",
      );
    }

    const url = new URL(`${this.baseUrl}${path}`);
    if (params) {
      for (const [key, value] of Object.entries(params)) {
        if (value !== undefined && value !== "") {
          url.searchParams.set(key, String(value));
        }
      }
    }

    const headers: Record<string, string> = {
      Accept: "application/json",
    };
    if (this.token) {
      headers.Authorization = `Bearer ${this.token}`;
    }

    let payload: string | undefined;
    if (body !== undefined) {
      headers["Content-Type"] = "application/json; charset=utf-8";
      payload = JSON.stringify(body);
    }

    const response = await fetch(url, {
      method,
      headers,
      body: payload,
      signal: AbortSignal.timeout(30_000),
    });

    const text = await response.text();
    if (!response.ok) {
      throw new Error(`Aniyomi API ${response.status} ${response.statusText}: ${text.slice(0, 500)}`);
    }

    try {
      return JSON.parse(text) as T;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      throw new Error(`Aniyomi API returned non-JSON body (${response.status}): ${msg} — ${text.slice(0, 200)}`);
    }
  }

  health(): Promise<ApiHealthResponse> {
    return this.request<ApiHealthResponse>("/api/health");
  }

  categories(): Promise<ApiCategory[]> {
    return this.request<ApiCategory[]>("/api/categories");
  }

  library(options?: {
    q?: string;
    categoryId?: string;
    sourceId?: string;
    unreadOnly?: boolean;
    limit?: number;
    offset?: number;
  }): Promise<ApiLibraryResponse> {
    return this.request<ApiLibraryResponse>("/api/library", options);
  }

  tasteProfile(limit?: number): Promise<ApiTasteProfileResponse> {
    return this.request<ApiTasteProfileResponse>("/api/library/taste-profile", { limit });
  }

  mangaDetail(mangaId: string): Promise<ApiMangaDetailResponse> {
    return this.request<ApiMangaDetailResponse>(`/api/library/${mangaId}`);
  }

  history(options?: { q?: string; limit?: number }): Promise<ApiHistoryItem[]> {
    return this.request<ApiHistoryItem[]>("/api/history", options);
  }

  repos(): Promise<ApiExtensionRepo[]> {
    return this.request<ApiExtensionRepo[]>("/api/repos");
  }

  sources(options?: { q?: string; lang?: string }): Promise<ApiMangaSource[]> {
    return this.request<ApiMangaSource[]>("/api/sources", options);
  }

  sourceFilters(sourceId: string): Promise<ApiSourceFiltersResponse> {
    return this.request<ApiSourceFiltersResponse>(`/api/sources/${sourceId}/filters`);
  }

  searchSource(
    sourceId: string,
    options: { query?: string; includeTags?: string[]; excludeTags?: string[]; page?: number },
  ): Promise<ApiSourceSearchResponse> {
    return this.request<ApiSourceSearchResponse>(`/api/sources/${sourceId}/search`, {
      q: options.query,
      includeTags: options.includeTags?.join(","),
      excludeTags: options.excludeTags?.join(","),
      page: options.page ?? 1,
    });
  }

  sourceMangaDetails(sourceId: string, mangaUrl: string): Promise<ApiSourceMangaDetailResponse> {
    return this.request<ApiSourceMangaDetailResponse>(`/api/sources/${sourceId}/manga`, {
      url: mangaUrl,
    });
  }

  popularSource(sourceId: string, page = 1): Promise<ApiSourceSearchResponse> {
    return this.request<ApiSourceSearchResponse>(`/api/sources/${sourceId}/popular`, {
      page,
    });
  }

  latestSource(sourceId: string, page = 1): Promise<ApiSourceSearchResponse> {
    return this.request<ApiSourceSearchResponse>(`/api/sources/${sourceId}/latest`, {
      page,
    });
  }

  readLists(): Promise<ApiReadList[]> {
    return this.request<ApiReadList[]>("/api/readlists");
  }

  readListDetail(readListId: string): Promise<ApiReadList> {
    return this.request<ApiReadList>(`/api/readlists/${readListId}`);
  }

  createReadList(name: string, mangaIds: string[], color?: number): Promise<ApiWriteSuccessResponse> {
    return this.request<ApiWriteSuccessResponse>(
      "/api/readlists",
      undefined,
      "POST",
      { name, mangaIds, ...(color !== undefined ? { color } : {}) },
    );
  }

  addMangasToReadList(readListId: string, mangaIds: string[]): Promise<ApiWriteSuccessResponse> {
    return this.request<ApiWriteSuccessResponse>(
      `/api/readlists/${readListId}/items`,
      undefined,
      "POST",
      { mangaIds },
    );
  }

  reorderReadList(readListId: string, orderedMangaIds: string[]): Promise<ApiWriteSuccessResponse> {
    return this.request<ApiWriteSuccessResponse>(
      `/api/readlists/${readListId}/order`,
      undefined,
      "PUT",
      { orderedMangaIds },
    );
  }

  updateReadList(
    readListId: string,
    updates: { name?: string; color?: number },
  ): Promise<ApiWriteSuccessResponse> {
    return this.request<ApiWriteSuccessResponse>(
      `/api/readlists/${readListId}`,
      undefined,
      "PUT",
      updates,
    );
  }

  removeMangaFromReadList(readListId: string, mangaId: string): Promise<ApiWriteSuccessResponse> {
    return this.request<ApiWriteSuccessResponse>(
      `/api/readlists/${readListId}/items/${mangaId}`,
      undefined,
      "DELETE",
    );
  }

  deleteReadList(readListId: string): Promise<ApiWriteSuccessResponse> {
    return this.request<ApiWriteSuccessResponse>(
      `/api/readlists/${readListId}`,
      undefined,
      "DELETE",
    );
  }

  setMangaCategories(mangaId: string, categoryIds: string[]): Promise<ApiWriteSuccessResponse> {
    return this.request<ApiWriteSuccessResponse>(
      `/api/library/${mangaId}/categories`,
      undefined,
      "PUT",
      { categoryIds },
    );
  }

  addSourceMangaToLibrary(options: {
    sourceId: string;
    mangaUrl: string;
    title?: string;
    categoryIds?: string[];
    readListId?: string;
  }): Promise<ApiWriteSuccessResponse> {
    return this.request<ApiWriteSuccessResponse>(
      "/api/library",
      undefined,
      "POST",
      options,
    );
  }
}
