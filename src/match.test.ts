// 매칭 룰 단위 검증 (네트워크 불필요 — 실데이터 기반 픽스처)
// 실행: npm test   (tsx src/match.test.ts)
import { evaluate, rankCandidates, type Profile } from "./match.js";
import type { Service, Conditions } from "./gov24.js";

let pass = 0, fail = 0;
function check(name: string, cond: boolean) {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.error(`  ✗ ${name}`); }
}

// --- 픽스처: 2건은 2026-05-31 실호출에서 캡처한 실데이터 ---
const cond유아학비: Conditions = { 서비스ID: "000000465790", 서비스명: "유아학비 (누리과정) 지원", JA0110: 3, JA0111: 5, JA0201: "Y", JA0202: "Y", JA0203: "Y", JA0204: "Y", JA0205: "Y", JA0322: "Y" };
const cond근로장려금: Conditions = { 서비스ID: "105100000001", 서비스명: "근로·자녀장려금", JA0110: 18, JA0111: 65, JA0201: "Y", JA0202: "Y", JA0203: "Y", JA0204: "Y", JA0205: "Y" };
// 합성: 임산부 전용(연령 무관)
const cond임산부: Conditions = { 서비스ID: "T-PREG", 서비스명: "임산부 교통비 지원", JA0302: "Y" };
// 합성: 예비창업 + 소득 0~50% 전용
const cond창업: Conditions = { 서비스ID: "T-START", 서비스명: "예비창업 자금", JA1101: "Y", JA0201: "Y" };

const svc = (id: string, 명: string, extra: Partial<Service> = {}): Service => ({ 서비스ID: id, 서비스명: 명, ...extra });

console.log("[match.test] 시작");

// 1. 연령 하드필터
check("5세 → 유아학비(3~5) 적합", evaluate(svc("000000465790", "유아학비"), cond유아학비, { age: 5 }).eligible);
check("35세 → 유아학비(3~5) 부적합", !evaluate(svc("000000465790", "유아학비"), cond유아학비, { age: 35 }).eligible);
check("35세 → 근로장려금(18~65) 적합", evaluate(svc("105100000001", "근로장려금"), cond근로장려금, { age: 35 }).eligible);
check("70세 → 근로장려금(18~65) 부적합", !evaluate(svc("105100000001", "근로장려금"), cond근로장려금, { age: 70 }).eligible);

// 2. 소득 하드필터
check("소득 101~200%(idx3) → 창업(0~50%만) 부적합", !evaluate(svc("T-START", "창업"), cond창업, { age: 40, income: 3, traits: ["JA1101"] }).eligible);
check("소득 0~50%(idx0) → 창업(0~50%) 적합", evaluate(svc("T-START", "창업"), cond창업, { age: 40, income: 0, traits: ["JA1101"] }).eligible);

// 3. 특성 가점
const r임산부 = evaluate(svc("T-PREG", "임산부 교통비"), cond임산부, { age: 30, traits: ["JA0302"] });
check("임산부 특성 일치 시 가점(score>=3)", r임산부.eligible && r임산부.score >= 3);

// 4. 랭킹: 임산부+경기 프로필이 임산부 서비스를 상위에 둠
const services: Service[] = [
  svc("105100000001", "근로·자녀장려금"),
  svc("T-PREG", "임산부 교통비 지원", { 소관기관명: "경기도", 서비스분야: "임신·출산" }),
];
const condMap = new Map<string, Conditions>([
  ["105100000001", cond근로장려금], ["T-PREG", cond임산부],
]);
const profile: Profile = { age: 30, traits: ["JA0302"], field: "임신", region: "경기" };
const ranked = rankCandidates(services, condMap, profile, 10);
check("랭킹 1위 = 임산부 교통비", ranked.length > 0 && ranked[0].서비스명 === "임산부 교통비 지원");

console.log(`[match.test] 결과: ${pass} pass / ${fail} fail`);
if (fail > 0) process.exit(1);
