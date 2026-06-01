# 배포 실행 체크리스트 (주인님 직접 단계)

> 순서대로 따라 하시면 됩니다. 대부분은 `scripts\subsidy-deploy.ps1` 하나로 자동화됩니다.

## A. 복지로·온통청년 활용신청 (브라우저, 각 1클릭)

> 보조금24처럼 자동승인. data.go.kr 같은 계정·같은 키가 그대로 적용됩니다.

- [ ] 복지로 중앙부처: data.go.kr/data/**15090532**/openapi.do → `활용신청` → 활용목적 입력 → 라이선스 `동의` → `신청`
- [ ] (선택) 복지로 지자체: data.go.kr/data/**15108347**/openapi.do
- [ ] 온통청년: data.go.kr/data/**15143273**/openapi.do
> Claude가 활용목적까지 채워드릴 수 있으나, **동의·신청 버튼은 직접** 누르셔야 합니다.

## B. Supabase service_role 키 확보 (1회)

- [ ] Supabase 대시보드 → 프로젝트 **mic-ai-etf** → Project Settings → API
- [ ] **service_role** 키 복사 (⚠️ 비밀키 — 절대 git/공개 금지)
- [ ] `scripts\.env` 에 한 줄 추가: `SUPABASE_SERVICE_ROLE_KEY=<복사한 키>`
  (`SUPABASE_URL=https://yoqqgugokrmecmkelycs.supabase.co` 는 이미 .env.example에 있음)

## C. 개발 머신: 설치 → 적재 → 빌드 → 배포 (도우미 스크립트)

> 사전: Node 20+, (배포 시) Fly CLI 설치 `iwr https://fly.io/install.ps1 -useb | iex`

```powershell
powershell -ExecutionPolicy Bypass -File "D:\0김민철\개인\mywiki\scripts\subsidy-deploy.ps1"
```

스크립트가 순서대로: `npm install` → (.env 확인) → `npm run ingest`(Supabase 적재) → `npm run build` → `fly launch`/`fly secrets import`/`fly deploy` 를 안내하며 실행합니다. 각 단계 전 확인을 받습니다.

수동으로 하실 경우:
```powershell
cd D:\0김민철\개인\mywiki\subsidy-mcp
copy ..\scripts\.env .env          # 키 가져오기 (SUPABASE_SERVICE_ROLE_KEY 포함됐는지 확인)
npm install
npm run ingest                      # gov24 10,957건 → Supabase subsidy_* 적재
npm run smoke                       # (선택) 라이브 매칭 확인
npm run build
fly launch --no-deploy --copy-config
Get-Content .env | fly secrets import
fly deploy
```

## D. GitHub Actions 시크릿 (야간 자동 적재용)

- [ ] GitHub repo → Settings → Secrets and variables → Actions → New repository secret
- [ ] `DATA_GO_KR_BOJOGUM_KEY` = 공공데이터포털 키
- [ ] `SUPABASE_URL` = https://yoqqgugokrmecmkelycs.supabase.co
- [ ] `SUPABASE_SERVICE_ROLE_KEY` = service_role 키
> 등록하면 매일 04:00 KST 자동 적재(`.github/workflows/ingest.yml`).

## E. Claude에 MCP 등록 (배포 후)

```bash
claude mcp add --transport http subsidy https://subsidy-mcp.fly.dev/mcp
claude mcp list
```

## 검증 포인트

- [ ] `node verify.mjs` → 8/8 pass (이미 통과)
- [ ] 적재 후 Supabase에서 `select count(*) from subsidy_services;` ≈ 10,957
- [ ] `curl https://subsidy-mcp.fly.dev/healthz` → `{"status":"ok"}`
