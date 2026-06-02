// MCP 서버 빌더 (stdio·http 공용). 개인정보 미수집 — 구간 입력만.
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { getDataset } from "./loader.js";
import { rankCandidates, type Profile, type Candidate } from "./match.js";
import { TRAIT_PRESETS, INCOME_LABELS } from "./codebook.js";
import { serviceDetail } from "./gov24.js";
import { db, hasDb, T } from "./db.js";

const DISCLAIMER =
  "※ 이 결과는 받을 가능성이 있는 '후보'이며 수혜 확정이 아닙니다. 정확한 자격은 신청 페이지에서 확인하세요.";

function toTraitCodes(labels?: string[]): string[] {
  if (!labels) return [];
  return labels.map((l) => TRAIT_PRESETS[l] ?? l).filter(Boolean);
}

// 익명 검색 수요 로그 — 개인정보 미수집, 비식별 구간만. 응답을 지연시키지 않는 fire-and-forget.
function logSearch(
  a: { age?: number; income?: number; gender?: string; region?: string; traits?: string[]; field?: string },
  cands: Candidate[],
): void {
  if (!hasDb()) return;
  void db().from(T.searches).insert({
    age: a.age ?? null, income: a.income ?? null, gender: a.gender ?? null,
    region: a.region ?? null, traits: a.traits ?? [], field: a.field ?? null,
    result_count: cands.length,
    top_service_ids: cands.slice(0, 5).map((c) => c.서비스ID),
    source: "mcp",
  }).then(() => {}, () => {}); // 실패해도 검색 응답에는 영향 없음
}

export function buildServer(): McpServer {
  const server = new McpServer({ name: "subsidy-mcp", version: "0.1.0" });

  server.tool(
    "search_subsidy",
    "연령대·소득구간·특성 등 비식별 구간 정보로 받을 만한 보조금 후보를 점수순으로 안내합니다.",
    {
      age: z.number().int().min(0).max(120).optional().describe("연령(연령대 대표값, 예: 30대→35)"),
      income: z.number().int().min(0).max(4).optional().describe("중위소득 구간 0:0~50% 1:51~75% 2:76~100% 3:101~200% 4:200%초과"),
      gender: z.enum(["M", "F"]).optional(),
      traits: z.array(z.string()).optional().describe("특성 라벨 또는 JA코드 (예: 임산부, 예비창업)"),
      field: z.string().optional().describe("관심 서비스분야 키워드"),
      region: z.string().optional().describe("지역 키워드 (예: 경기, 광주)"),
      limit: z.number().int().min(1).max(50).optional(),
    },
    async (a) => {
      const profile: Profile = {
        age: a.age, income: a.income as Profile["income"], gender: a.gender,
        traits: toTraitCodes(a.traits), field: a.field, region: a.region,
      };
      const ds = await getDataset();
      const cands = rankCandidates([...ds.svc.values()], ds.cond, profile, a.limit ?? 10);
      logSearch(a, cands); // 익명 수요 로그 (비동기, 응답 비차단)
      if (cands.length === 0)
        return { content: [{ type: "text", text: `조건에 맞는 후보를 찾지 못했습니다. 특성/분야를 줄여보세요.\n${DISCLAIMER}` }] };
      const lines = cands.map((c, i) =>
        `${i + 1}. ${c.서비스명}${c.지원유형 ? ` [${c.지원유형}]` : ""}` +
        `\n   - ${(c.지원내용 ?? "").slice(0, 120)}` +
        `\n   - 소관: ${c.소관기관명 ?? "-"} / 분야: ${c.서비스분야 ?? "-"}` +
        `\n   - 신청바로가기: ${c.상세조회URL ?? "-"}` +
        `\n   - 매칭근거: ${c.reasons.join(", ") || "기본 적합"}`,
      );
      return { content: [{ type: "text", text: `후보 ${cands.length}건 (적합도순)\n\n${lines.join("\n\n")}\n\n${DISCLAIMER}` }] };
    },
  );

  server.tool(
    "get_subsidy_detail",
    "서비스ID로 보조금 상세(지원내용·신청방법·구비서류·온라인신청URL)를 조회합니다.",
    { 서비스ID: z.string().describe("보조금24 서비스 고유 ID") },
    async (a) => {
      const r = await serviceDetail(a.서비스ID);
      const d = r.data?.[0];
      if (!d) return { content: [{ type: "text", text: "해당 서비스ID의 상세를 찾지 못했습니다." }] };
      return { content: [{ type: "text", text: `${JSON.stringify(d, null, 2)}\n\n${DISCLAIMER}` }] };
    },
  );

  server.tool(
    "next_question",
    "현재까지 입력으로 결과를 좁히기 위해 다음에 물을 1개 질문을 제안합니다(찾기 귀찮은 사람용 최소 문답).",
    {
      age: z.number().optional(), income: z.number().optional(),
      traits: z.array(z.string()).optional(), region: z.string().optional(),
    },
    async (a) => {
      let q: string;
      if (a.age == null) q = "연령대가 어떻게 되시나요? (예: 20대/30대/60대 이상)";
      else if (a.region == null) q = "어느 지역에 사시나요? (시·군·구, 예: 경기 광주)";
      else if (!a.traits || a.traits.length === 0)
        q = `해당되는 상황이 있나요? (복수 선택 가능): ${Object.keys(TRAIT_PRESETS).slice(0, 12).join(", ")} …`;
      else if (a.income == null)
        q = `가구 소득 구간이 어디에 가까운가요? ${INCOME_LABELS.map((l, i) => `${i}:${l}`).join(" / ")} (모르면 건너뛰기)`;
      else q = "충분합니다. 결과를 보여드릴까요?";
      return { content: [{ type: "text", text: q }] };
    },
  );

  server.tool(
    "list_traits",
    "선택 가능한 특성 라벨과 대응 JA코드를 반환합니다.",
    {},
    async () => ({ content: [{ type: "text", text: JSON.stringify(TRAIT_PRESETS, null, 2) }] }),
  );

  return server;
}
