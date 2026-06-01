# subsidy-mcp — 보조금 안내 MCP (MVP v0.1)

개인정보 없이 **연령대·소득구간·특성·지역** 같은 비식별 구간 정보만으로, 받을 만한 정부 보조금 **후보**를 점수순으로 안내하는 MCP 서버. 데이터는 보조금24(정부24) `gov24 v3` API. 타깃은 "찾기 귀찮은 사람".

> ⚠️ 결과는 "확인해볼 후보"이며 수혜 확정이 아닙니다. 정확한 자격은 신청 페이지에서 확인.

## 구조

```
src/
  codebook.ts   JA 지원조건 코드북(명세 확정) + 특성 프리셋
  gov24.ts      보조금24 API 클라이언트 (serviceList/serviceDetail/supportConditions)
  loader.ts     목록+조건 조인 적재 (MVP: 페이지 cap / 운영: Supabase 배치)
  match.ts      룰 매칭 — 하드필터(연령·성별·소득) + 가점(특성·분야·지역), LLM 미사용
  server.ts     MCP 서버 (search_subsidy / get_subsidy_detail / next_question / list_traits)
  smoke.ts      라이브 스모크 테스트
  match.test.ts 매칭 단위 검증
verify.mjs      의존성 없는 매칭 검증 (node verify.mjs) — 8/8 통과
```

## 설정

```bash
cp .env.example .env   # DATA_GO_KR_BOJOGUM_KEY 등 입력 (공공데이터포털 키)
npm install
```

## 실행

```bash
node verify.mjs                       # 매칭 룰 검증 (의존성 불필요)
DATA_GO_KR_BOJOGUM_KEY=... npm run smoke   # 라이브 데이터 시연
npm run ingest                        # gov24 전량 → Supabase subsidy_* 적재 (야간 배치)
npm run build && npm start            # MCP 서버 (stdio)
npm run start:http                    # MCP 서버 (HTTP, Fly.io용 :8080)
```

## 배포 (Fly.io)

```bash
fly launch --no-deploy --copy-config
Get-Content .env | fly secrets import   # 키 일괄 등록(평문 노출 X)
fly deploy
claude mcp add --transport http subsidy https://subsidy-mcp.fly.dev/mcp
```

데이터는 `subsidy_services`/`subsidy_conditions`(ETF Insight Supabase, `subsidy_` 접두)에 야간 배치로 적재되고, 서버는 DB를 조회(없으면 라이브 API 폴백). GitHub Actions `ingest.yml`이 매일 04:00 KST 갱신.

## MCP 등록 (Claude Code/Desktop)

배포(예: Fly.io) 후:
```bash
claude mcp add --transport http subsidy https://subsidy-mcp.fly.dev/mcp
```

## 도구

| 도구 | 입력 | 출력 |
|---|---|---|
| `search_subsidy` | age, income(0~4), gender, traits[], field, region | 적합 후보 + 신청 바로가기(상세조회URL) |
| `get_subsidy_detail` | 서비스ID | 지원내용·신청방법·구비서류·온라인신청URL |
| `next_question` | 현재 입력 | 좁히기 위한 다음 질문 1개 |
| `list_traits` | — | 특성 라벨↔JA코드 |

## 데이터 / 코드북

- 출처: 보조금24 `api.odcloud.kr/api/gov24/v3` (행정안전부, data.go.kr 15113968) · 전국 10,957건
- 지원조건은 `supportConditions`가 JA 코드로 정규화 제공 → 자연어 파싱 최소화, 실시간 LLM 0회.
- 코드북 상세: 위키 `[[subsidy-mcp/api-schema-gov24-v1]]`

## MVP 한계 / 다음

- `loader`는 현재 페이지 cap(부분 적재). 운영은 야간 배치로 Supabase 전량 적재(기획서 §5).
- HTTP 전송(Fly.io)·복지로/온통청년/기업마당 소스 통합은 후속.
- 본 sandbox에선 npm 레지스트리 차단으로 의존성 미설치 — `npm install`은 개발 머신/CI에서 수행.
