// MCP 서버 빌더 (stdio·http 공용). 개인정보 미수집 — 구간 입력만.
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { getDataset } from "./loader.js";
import { rankCandidates, type Profile, type Candidate } from "./match.js";
import { JA, TRAIT_PRESETS, INCOME_LABELS } from "./codebook.js";
import { serviceDetail } from "./gov24.js";
import { db, hasDb, T } from "./db.js";
import { INPUT, LimitError, LIMITS, LOG_ROW, perKstDay, perMinute, takeAll, WindowCounter } from "./limits.js";

const DISCLAIMER =
  "※ 이 결과는 받을 가능성이 있는 '후보'이며 수혜 확정이 아닙니다. 정확한 자격은 신청 페이지에서 확인하세요.";

// 특성 라벨(또는 JA코드) → 코드북에 있는 JA코드. 모르는 값이면 undefined
function traitCode(label: string): string | undefined {
  if (Object.hasOwn(TRAIT_PRESETS, label)) return TRAIT_PRESETS[label];
  return Object.hasOwn(JA, label) ? label : undefined;
}

// 코드북에 있는 특성만, 같은 코드는 한 번만 남긴다. 코드 → 사용자가 쓴 라벨
function knownTraits(labels: string[] = []): Map<string, string> {
  const out = new Map<string, string>();
  for (const l of labels) {
    const code = traitCode(l);
    if (code && !out.has(code)) out.set(code, l);
  }
  return out;
}

const searchTotal = [new WindowCounter(LIMITS.searchPerMinute, perMinute)];
const searchPerClient = [new WindowCounter(LIMITS.searchPerMinuteIp, perMinute)];
const logTotal = [new WindowCounter(LIMITS.logPerDay, perKstDay), new WindowCounter(LIMITS.logPerMinute, perMinute)];
const logPerClient = [new WindowCounter(LIMITS.logPerDayIp, perKstDay), new WindowCounter(LIMITS.logPerMinuteIp, perMinute)];
const cut = (s: string | undefined) => s?.trim().slice(0, LOG_ROW.text) || null;

// 익명 검색 수요 로그 — 개인정보 미수집, 비식별 구간만. 응답을 지연시키지 않는 fire-and-forget.
// 짧게 잘라 저장하고, 저장 상한을 넘으면 로그만 건너뛴다. 실패해도 검색 응답에는 영향 없음.
function logSearch(
  a: { age?: number; income?: number; gender?: string; region?: string; field?: string },
  traits: string[],
  cands: Candidate[],
  client?: string,
): void {
  try {
    if (!hasDb() || !takeAll(logTotal, logPerClient, client)) return;
    void db().from(T.searches).insert({
      age: a.age ?? null, income: a.income ?? null, gender: a.gender ?? null,
      region: cut(a.region), traits: traits.slice(0, LOG_ROW.traits), field: cut(a.field),
      result_count: cands.length,
      top_service_ids: cands.slice(0, 5).map((c) => c.서비스ID),
      source: "mcp",
    }).then(() => {}, () => {});
  } catch { /* 로그 실패는 무시 */ }
}

const errorText = (text: string) => ({ content: [{ type: "text" as const, text }], isError: true });

/** client: 요청자 구분값(IP). 없으면 요청자별 제한을 적용하지 않는다(로컬 stdio). */
export function buildServer(client?: string): McpServer {
  const server = new McpServer({ name: "subsidy-mcp", version: "1.0.0" });

  server.tool(
    "search_subsidy",
    "연령대·소득구간·특성 등 비식별 구간 정보로 받을 만한 보조금 후보를 점수순으로 안내합니다.",
    {
      age: z.number().int().min(0).max(120).optional().describe("연령(연령대 대표값, 예: 30대→35)"),
      income: z.number().int().min(0).max(4).optional().describe("중위소득 구간 0:0~50% 1:51~75% 2:76~100% 3:101~200% 4:200%초과"),
      gender: z.enum(["M", "F"]).optional(),
      traits: z.array(z.string().max(INPUT.trait)).max(INPUT.traits).optional().describe("특성 라벨 또는 JA코드 (예: 임산부, 예비창업)"),
      field: z.string().max(INPUT.text).optional().describe("관심 서비스분야 키워드"),
      region: z.string().max(INPUT.text).optional().describe("지역 키워드 (예: 경기, 광주)"),
      limit: z.number().int().min(1).max(50).optional(),
    },
    async (a) => {
      if (!takeAll(searchTotal, searchPerClient, client))
        return errorText("지금 검색 요청이 많습니다. 1분 뒤 다시 시도해 주세요.");
      const traits = knownTraits(a.traits);
      const profile: Profile = {
        age: a.age, income: a.income as Profile["income"], gender: a.gender,
        traits: [...traits.keys()], field: a.field, region: a.region,
      };
      const ds = await getDataset();
      const cands = rankCandidates(ds.svc.values(), ds.cond, profile, a.limit ?? 10);
      logSearch(a, [...traits.values()], cands, client); // 익명 수요 로그 (비동기, 응답 비차단)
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
    { service_id: z.string().max(INPUT.serviceId).describe("보조금24 서비스 고유 ID(서비스ID)") },
    async (a) => {
      const notFound = { content: [{ type: "text" as const, text: "해당 서비스ID의 상세를 찾지 못했습니다." }] };
      const id = a.service_id.trim();
      if (!/^[A-Za-z0-9._:-]+$/.test(id)) return notFound;
      // 적재된 목록에 있는 ID만 외부에 조회한다. 목록을 준비하지 못했으면 외부를 부르지 않고 오류로 답한다.
      const known = (await getDataset()).svc.get(id);
      if (!known) return notFound;
      let d: Record<string, unknown> | null;
      let note = "";
      try {
        d = await serviceDetail(id, client);
      } catch (e) {
        // 한도 초과나 외부 장애 때는 이미 가진 기본 정보로 답한다
        if (!(e instanceof LimitError)) console.error("[detail] error:", (e as Error).message);
        d = known;
        note = "※ 지금은 상세 조회가 어려워 저장된 기본 정보로 안내합니다. 구비서류 등은 신청 페이지에서 확인하거나 잠시 후 다시 조회해 주세요.\n";
      }
      if (!d) return notFound;
      return { content: [{ type: "text", text: `${JSON.stringify(d, null, 2)}\n\n${note}${DISCLAIMER}` }] };
    },
  );

  server.tool(
    "next_question",
    "현재까지 입력으로 결과를 좁히기 위해 다음에 물을 1개 질문을 제안합니다(찾기 귀찮은 사람용 최소 문답).",
    {
      age: z.number().optional(), income: z.number().optional(),
      traits: z.array(z.string().max(INPUT.trait)).max(INPUT.traits).optional(),
      region: z.string().max(INPUT.text).optional(),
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
