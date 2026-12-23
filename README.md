# 🎯 subsidy-mcp — 익명으로 "받을 보조금"을 찾아주는 MCP 서버

> **회원가입도, 개인정보도 없이.** 나이대·사는 곳·상황만 말하면 전국 정부 지원금 **약 11,000건**에서
> 받을 만한 후보를 자격까지 따져 골라주고, **신청 페이지로 바로 연결**합니다.

데이터는 보조금24(정부24) `gov24 v3` 공식 API. 룰 기반 매칭이라 **실시간 LLM 호출 0회** — 빠르고 비용이 없습니다.

## ✨ 무엇이 다른가 (정부24·보조금24 대비)

- 🔒 **개인정보 0** — 로그인·인증 없이 비식별 구간(연령대·소득구간·지역·특성)만 입력합니다.
- 🎯 **검색이 아니라 자격 추론** — 연령·소득·성별·특성으로 "받을 자격이 되는지"를 따져 후보를 좁혀줍니다.
- 🔗 **발견에서 끝나지 않음** — 지원내용·지원금액·신청방법·구비서류·신청기한과 **온라인 신청 바로가기 URL**까지 제공합니다.

## 🔎 무엇을 조회할 수 있나

**검색 입력**(모두 선택): 연령 · 중위소득 구간(0~50% ~ 200% 초과) · 성별 · 지역(시·군·구) · 관심분야

**상황별 특성**(17종): 임산부 · 출산/입양 · 난임 · 다자녀 · 한부모 · 1인가구 · 다문화 · 무주택 · 장애인 · 국가보훈 · 질환자 · 직장인 · 구직자 · 예비창업 · 자영업/소상공인 · 농업인 · 어업인

**포괄 분야**(전국 10,958건):

| 분야 | 건수 | 분야 | 건수 |
|---|---:|---|---:|
| 생활안정 | 2,277 | 고용·창업 | 846 |
| 농림축산어업 | 1,674 | 문화·환경 | 666 |
| 보육·교육 | 1,511 | 보호·돌봄 | 640 |
| 보건·의료 | 1,222 | 행정·안전 | 637 |
| 임신·출산 | 916 | 주거·자립 | 569 |

**사업별 제공 정보**: 사업명 · 지원내용/지원금액 · 지원유형(현금/현물/서비스/감면) · 신청방법 · 신청기한 · 온라인 신청 URL · 소관기관 · 전화문의 · **매칭근거**(왜 추천되는지)

## 🚀 빠른 시작 (Claude Code / Desktop)

```bash
claude mcp add --transport http subsidy https://subsidy-mcp.fly.dev/mcp
```

등록 후 이렇게 물어보세요 — *"40세 임산부이고 제주 사는데 받을 수 있는 지원금 알려줘"*

> ⚠️ 결과는 **"확인해볼 후보"**이며 수혜 확정이 아닙니다. 정확한 자격은 각 사업의 신청 페이지에서 확인하세요.

---

## 구조

```
src/
  codebook.ts   JA 지원조건 코드북(명세 확정) + 특성 프리셋
  gov24.ts      보조금24 API 클라이언트 (serviceList/serviceDetail/supportConditions)
  loader.ts     목록+조건 조인 적재 (Supabase 우선, 없으면 라이브 API 폴백)
  match.ts      룰 매칭 — 하드필터(연령·성별·소득) + 가점(특성·분야·지역), LLM 미사용
  server.ts     MCP 서버 (search_subsidy / get_subsidy_detail / next_question / list_traits)
  smoke.ts      라이브 스모크 테스트
  match.test.ts 매칭 단위 검증
  limits.ts     사용량 제한값·카운터·캐시
test/           로컬 서버 통합 시험 (가짜 외부 API 사용, 실제 키 불필요)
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
| `get_subsidy_detail` | service_id(서비스ID) | 지원내용·신청방법·구비서류·온라인신청URL |
| `next_question` | 현재 입력 | 좁히기 위한 다음 질문 1개 |
| `list_traits` | — | 특성 라벨↔JA코드 |

## 사용 제한

모두가 안정적으로 쓰도록 제한이 있습니다.

- 요청: IP당 분당 60회. 넘으면 429로 답하며 1분 안에 풀립니다. 검색과 상세 조회는 이보다 적을 수 있습니다.
- 입력: `field`·`region` 100자, `traits` 50개(각 50자), `service_id` 64자까지. `traits`는 `list_traits`에 나오는 값만 반영합니다.
- 요청 본문은 32KB, 한 요청에 묶는 메시지는 5개까지입니다.
- 상세 조회가 몰리면 저장된 기본 정보로 답할 수 있습니다.

## 데이터 / 코드북

- 출처: 보조금24 `api.odcloud.kr/api/gov24/v3` (행정안전부, data.go.kr 15113968) · 전국 10,958건
- 지원조건은 `supportConditions`가 JA 코드로 정규화 제공 → 자연어 파싱 최소화, 실시간 LLM 0회.
- 코드북 상세: `src/codebook.ts` 참고.

## 로드맵 / 다음 단계

- 복지로·온통청년·기업마당 소스 통합으로 커버리지 확대.
- `지원대상` 원문 분석 기반 타깃 특성 정제(매칭 정밀도 향상).
- 익명 검색 수요 데이터 기반 인사이트(미충족 수요 분석).
