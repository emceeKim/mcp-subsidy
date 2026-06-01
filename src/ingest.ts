// 야간 배치 적재 — gov24 전량 → Supabase subsidy_ 테이블 upsert
// 실행(개발/CI): SUPABASE_URL=.. SUPABASE_SERVICE_ROLE_KEY=.. DATA_GO_KR_BOJOGUM_KEY=.. npm run ingest
import { serviceList, supportConditions, type Service, type Conditions } from "./gov24.js";
import { db, T } from "./db.js";

// 로컬 실행 시 .env 자동 로드 (Node 20.12+/24 내장). CI/Docker는 실제 env라 .env 없으면 조용히 무시.
try { (process as unknown as { loadEnvFile?: (p?: string) => void }).loadEnvFile?.(); } catch { /* .env 없음 */ }

const now = () => new Date().toISOString();

function svcRow(s: Service) {
  return {
    service_id: s.서비스ID, name: s.서비스명, summary: s.서비스목적요약 ?? null,
    target: s.지원대상 ?? null, criteria: s.선정기준 ?? null, content: s.지원내용 ?? null,
    support_type: s.지원유형 ?? null, apply_method: s.신청방법 ?? null, deadline: s.신청기한 ?? null,
    detail_url: s.상세조회URL ?? null, agency: s.소관기관명 ?? null, agency_type: s.소관기관유형 ?? null,
    user_type: s.사용자구분 ?? null, field: s.서비스분야 ?? null, receipt_org: s.접수기관 ?? null,
    phone: s.전화문의 ?? null, source: "gov24", raw: s as unknown, updated_at: now(),
  };
}
function condRow(c: Conditions) {
  const flags: string[] = [];
  for (const [k, v] of Object.entries(c)) if (/^JA\d/.test(k) && v === "Y") flags.push(k);
  return {
    service_id: c.서비스ID, age_min: (c.JA0110 as number | null) ?? null,
    age_max: (c.JA0111 as number | null) ?? null, flags, source: "gov24",
    raw: c as unknown, updated_at: now(),
  };
}

async function fetchAll<T>(fn: (p: number, per: number) => Promise<{ data: T[] }>, per = 500): Promise<T[]> {
  const out: T[] = [];
  for (let p = 1; ; p++) {
    const r = await fn(p, per);
    out.push(...r.data);
    if (r.data.length < per) break;
  }
  return out;
}
async function upsertBatched(table: string, rows: Record<string, unknown>[], conflict: string): Promise<number> {
  let n = 0;
  for (let i = 0; i < rows.length; i += 500) {
    const chunk = rows.slice(i, i + 500);
    const { error } = await db().from(table).upsert(chunk, { onConflict: conflict });
    if (error) throw new Error(`${table} upsert: ${error.message}`);
    n += chunk.length;
  }
  return n;
}

async function main() {
  console.log("[ingest] gov24 serviceList 적재 중...");
  const svcs = await fetchAll((p, per) => serviceList(p, per));
  console.log(`[ingest] serviceList ${svcs.length}건`);
  console.log("[ingest] gov24 supportConditions 적재 중...");
  const conds = await fetchAll((p, per) => supportConditions(p, per));
  console.log(`[ingest] supportConditions ${conds.length}건`);

  const nS = await upsertBatched(T.services, svcs.map(svcRow), "service_id");
  const nC = await upsertBatched(T.conditions, conds.map(condRow), "service_id");
  await db().from(T.syncLog).insert({ source: "gov24", services_upserted: nS, conditions_upserted: nC, note: "full" });
  console.log(`[ingest] 완료: services=${nS} conditions=${nC}`);
}
main().catch((e) => { console.error("[ingest] 실패:", e.message); process.exit(1); });
