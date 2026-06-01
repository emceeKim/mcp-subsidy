// 실호출 스모크 테스트 — 보조금24 라이브 데이터로 매칭 시연
// 실행: DATA_GO_KR_BOJOGUM_KEY=... npm run smoke
import { loadDataset } from "./loader.js";
import { rankCandidates, type Profile } from "./match.js";

try { (process as unknown as { loadEnvFile?: (p?: string) => void }).loadEnvFile?.(); } catch { /* .env 없음 */ }

async function main() {
  console.log("[smoke] 보조금24 데이터 적재 중(최대 5페이지×100)...");
  const ds = await loadDataset(5, 100);
  console.log(`[smoke] serviceList ${ds.svc.size}건 / supportConditions ${ds.cond.size}건 적재`);

  const profiles: Record<string, Profile> = {
    "임산부·30대·경기": { age: 33, traits: ["JA0302"], field: "임신", region: "경기" },
    "예비창업·40대": { age: 42, traits: ["JA1101"] },
    "어르신·68세": { age: 68, traits: [] },
  };

  for (const [label, p] of Object.entries(profiles)) {
    const top = rankCandidates([...ds.svc.values()], ds.cond, p, 5);
    console.log(`\n=== [${label}] 상위 ${top.length}건 ===`);
    for (const c of top) {
      console.log(`  • ${c.서비스명} (score ${c.score}) — ${c.소관기관명 ?? "-"}`);
      console.log(`    근거: ${c.reasons.join(", ") || "기본"}`);
      console.log(`    신청: ${c.상세조회URL ?? "-"}`);
    }
  }
}
main().catch((e) => { console.error("[smoke] 실패:", e.message); process.exit(1); });
