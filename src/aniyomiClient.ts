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
  id: number;
  name: string;
  order: number;
  hidden: boolean;
}

export interface ApiLibraryManga {
  id: number;
  sourceId: number;
  sourceName: string;
  title: string;
  url: string;
  author: string | null;
  artist: string | null;
  description: string | null;
  genres: string[];
  status: number;
  thumbnailUrl: string | null;
  categoryIds: number[];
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
  id: number;
  mangaId: number;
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
  id: number;
  mangaId: number;
  chapterId: number;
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
  id: number;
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
  sourceId: number;
  sourceName: string;
  page: number;
  hasNextPage: boolean;
  results: ApiSourceManga[];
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

  private async request<T>(path: string, params?: Record<string, string | number | boolean | undefined>): Promise<T> {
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

    const response = await fetch(url, {
      method: "GET",
      headers,
      signal: AbortSignal.timeout(30_000),
    });

    const text = await response.text();
    if (!response.ok) {
      throw new Error(`Aniyomi API ${response.status} ${response.statusText}: ${text}`);
    }

    return JSON.parse(text) as T;
  }

  health(): Promise<ApiHealthResponse> {
    return this.request<ApiHealthResponse>("/api/health");
  }

  categories(): Promise<ApiCategory[]> {
    return this.request<ApiCategory[]>("/api/categories");
  }

  library(options?: {
    q?: string;
    categoryId?: number;
    sourceId?: number;
    unreadOnly?: boolean;
    limit?: number;
    offset?: number;
  }): Promise<ApiLibraryResponse> {
    return this.request<ApiLibraryResponse>("/api/library", options);
  }

  mangaDetail(mangaId: number): Promise<ApiMangaDetailResponse> {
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

  searchSource(sourceId: number, query: string, page = 1): Promise<ApiSourceSearchResponse> {
    return this.request<ApiSourceSearchResponse>(`/api/sources/${sourceId}/search`, {
      q: query,
      page,
    });
  }

  popularSource(sourceId: number, page = 1): Promise<ApiSourceSearchResponse> {
    return this.request<ApiSourceSearchResponse>(`/api/sources/${sourceId}/popular`, {
      page,
    });
  }

  latestSource(sourceId: number, page = 1): Promise<ApiSourceSearchResponse> {
    return this.request<ApiSourceSearchResponse>(`/api/sources/${sourceId}/latest`, {
      page,
    });
  }
}
