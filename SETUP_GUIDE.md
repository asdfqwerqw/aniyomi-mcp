# Aniyomi + `aniyomi-mcp` 연동 가이드 (Antigravity & MCP 클라이언트용)

커스텀 **Aniyomi** (`asdfqwerqw/aniyomi`) 폰 앱과 **`aniyomi-mcp`** (`asdfqwerqw/aniyomi-mcp`) 서버를 Antigravity(로컬 App / IDE / CLI) 또는 다른 MCP 클라이언트에 연결해, AI가 내 만화 라이브러리·취향·Read List·설치된 만화 소스를 실시간으로 조회하고 추천하게 만드는 가이드입니다.

---

## 1. 폰(Aniyomi Debug) 준비

1. **기존 라이브러리 옮기기 (선택)**
   - 기존 순정 Aniyomi → **설정 → 데이터 및 저장소 → 백업 생성** (`.tachibk`)
   - 새로 설치한 **Aniyomi Debug** → **설정 → 데이터 및 저장소 → 백업 복원**
2. **내장 Local HTTP API 켜기**
   - **설정 → 고급 → Local API server (MCP)**
   - **Enable local HTTP API server** 토글 ON
   - *(선택, 쓰기 도구 사용 시)* **Allow write API (MCP)** 토글 ON (AI가 Read List나 카테고리를 자동 정리할 수 있게 허용, 기본값 OFF)
   - 상단에 `Aniyomi Local API (MCP) — Listening on port 8765` 알림이 뜨는지 확인 (백그라운드 유지용 Foreground Service)
   - **Pair with PC (6-digit code)** 버튼을 눌러 화면에 뜬 **6자리 숫자 코드**(예: `482913`, 5분 유효·1회용) 확인

---

## 2. PC에서 6자리 코드로 원클릭 페어링 (`npm run pair`)

```bash
git clone https://github.com/asdfqwerqw/aniyomi-mcp.git
cd aniyomi-mcp
npm install
npm run build
npm run pair 482913
```

실행하면 자동으로:
1. 같은 Wi-Fi에서 UDP 자동 탐색으로 폰 IP/포트를 찾음 *(Tailscale 등 다른 망일 때만 뒤에 주소 추가: `npm run pair 482913 http://100.x.x.x:8765`)*
2. 6자리 코드를 폰의 32자 Bearer 토큰으로 안전하게 교환하고 `/api/health` 연결 확인
3. `~/.gemini/config/mcp_config.json`에 `aniyomi` MCP 서버 항목을 자동 등록 (기존 다른 MCP 설정은 그대로 유지)

완료 메시지(`✓ Paired & connected to Aniyomi...`, `✓ Updated MCP config...`)가 뜨면 **Antigravity에서 새 세션**을 열기만 하면 24개 툴이 바로 활성화됩니다!

---

## 3. 수동 설정이 필요할 때 (참고)

> **참고**: `aniyomi-mcp`는 로컬 `stdio` MCP 서버이므로, **로컬 PC의 Antigravity(App / IDE / CLI)**에 등록한 뒤 **새 대화 세션**을 시작하면 자동으로 로드됩니다. (클라우드 원격 VM 세션에서는 집 사설 IP `192.168.x.x`로 직접 접속할 수 없습니다.)

### 설정 파일 위치
- **Global 설정 (모든 로컬 세션에 적용)**: `~/.gemini/config/mcp_config.json`
- **Antigravity App에서 경로 열기**: 왼쪽 사이드바 **Plugins → Installed → MCP Servers → Copy Config File Path**
  - *참고: `MCP Servers`가 안 보이면 **Settings → General → Interface Layout**을 **Software Engineering**으로 전환하세요.*
- **Antigravity IDE**: 에디터 사이드 패널 **`...` → MCP Servers**
- **Antigravity CLI**: `/mcp` 명령으로 연결 상태 확인 및 재시작

### `mcp_config.json` 수동 예시

```json
{
  "mcpServers": {
    "aniyomi": {
      "command": "node",
      "args": ["/절대경로/aniyomi-mcp/dist/index.js"],
      "env": {
        "ANIYOMI_API_URL": "http://192.168.0.10:8765",
        "ANIYOMI_API_TOKEN": "<앱에서_복사한_32자_토큰>",
        "EXTENSION_REPO_URLS": "https://raw.githubusercontent.com/keiyoushi/extensions/repo/index.min.json"
      }
    }
  }
}
```

> Windows라면 `args` 경로에 슬래시(`/`) 또는 이스케이프된 역슬래시(`\\`)를 사용하세요. (예: `"C:/Users/username/aniyomi-mcp/dist/index.js"`)

설정 저장 후 **새 세션**을 열면 `aniyomi` MCP 툴 25개가 자동으로 활성화됩니다.

---

## 4. 제공되는 MCP 툴 (25개)

| 분류 | 툴 이름 | 용도 |
| :--- | :--- | :--- |
| **상태·라이브러리** | `aniyomi_health` | 연결 상태, 라이브러리/소스/레포 수 확인 |
| | `list_categories` | 만화 카테고리 목록 |
| | `list_library_manga` | 내 라이브러리 검색/필터(`query`, `categoryId`, `sourceId`, `unreadOnly`) |
| | `get_manga_detail` | 특정 만화 상세 + 전체 챕터 목록 |
| | `get_reading_history` | 최근 읽은 만화 기록 |
| **취향 분석** | `get_taste_profile` | 읽은 챕터·완독률 가중치 기반 선호 태그/작가/소스 통계 |
| **Read List (#1863) 조회** | `list_read_lists` | 내 Read List 목록 |
| | `get_read_list_detail` | 특정 Read List의 책 순서 및 미읽음 현황 |
| **라이브러리·Read List·카테고리 쓰기** *(앱에서 `Allow write API` ON 필요)* | `add_source_manga_to_library` | 외부 설치 소스 작품을 라이브러리에 직접 추가 (카테고리·Read List 동시 지정 가능) |
| | `create_read_list` | 새 Read List 생성 (이름, 만화 ID 순서, 스트라이프 색상) |
| | `add_mangas_to_read_list` | 기존 Read List에 만화 추가 |
| | `reorder_read_list` | Read List 내 책 순서 재정렬 |
| | `update_read_list` | Read List 이름 또는 스트라이프 색상 변경 |
| | `remove_manga_from_read_list` | Read List에서 특정 만화 제거 (라이브러리 유지) |
| | `delete_read_list` | Read List 삭제 (소속 만화는 라이브러리에 유지) |
| | `set_manga_categories` | 특정 만화의 카테고리 일괄 설정 |
| **설치된 소스 검색** | `list_installed_sources` | 폰에 설치된 만화 확장 소스 목록 (`lang`, `query`) |
| | `get_source_filters` | 특정 소스의 태그/장르/정렬 필터 목록 조회 |
| | `search_source_manga` | 키워드 및/또는 `includeTags`·`excludeTags`로 만화 검색 |
| | `get_source_manga_details` | 검색 결과 만화의 전체 태그·작가·줄거리 조회 |
| | `search_all_sources_manga` | 여러 설치된 소스 동시 검색 (`lang`, `sourceQuery`, `sourceIds`) |
| | `get_source_popular_manga` | 소스별 인기 만화 |
| | `get_source_latest_manga` | 소스별 최신 업데이트 |
| **확장 저장소** | `list_extension_repos` | 등록된 확장 저장소 목록 (오프라인 폴백 지원) |
| | `search_extension_repo_catalog` | 확장 레포 `index.min.json` 카탈로그 검색 |

---

## 5. 새 세션에서 바로 써먹을 추천 프롬프트

- *"내 Aniyomi 라이브러리 취향 프로필 분석해서 내가 좋아하는 태그랑 작가 정리해줘."*
- *"내 취향 상위 태그 기준으로 폰에 설치된 한국어 소스들에서 아직 안 본 만화 5개 찾아서 각 작품 태그랑 줄거리까지 확인해줘."*
- *"내 라이브러리에 같은 시리즈(1권, 2권, 3권...)로 흩어져 있는 작품들 찾아서 권수 순서대로 Read List로 묶어줘."*
- *"내 Read List 목록에서 안 읽은 작품들을 순서대로 정리하고, 장르에 맞게 카테고리도 분류해줘."*
- *"확장 저장소 카탈로그에서 한국어(ko) 지원하는 만화 소스 어떤 것들이 있는지 찾아줘."*

---

## 6. 간단한 트러블슈팅

- **`401 Unauthorized`**: `ANIYOMI_API_TOKEN`이 폰 앱의 토큰과 일치하는지 확인 (앱에서 **Copy API auth token**으로 다시 복사).
- **`ECONNREFUSED` / 타임아웃**:
  - 폰과 PC가 같은 Wi-Fi(또는 같은 Tailscale 네트워크)에 있는지 확인.
  - 폰의 **설정 → 고급 → 배터리 최적화 사용 안 함**을 켜두면 장시간 백그라운드 유지가 더 안정적입니다.
- **밖에서도 연결하고 싶을 때**: 폰과 PC에 **Tailscale** 설치 후 `ANIYOMI_API_URL`을 `http://<폰_Tailscale_IP>:8765`로 변경하면 어디서든 연결됩니다.
