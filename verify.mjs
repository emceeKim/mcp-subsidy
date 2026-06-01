// 의존성 없는 매칭 로직 검증 (node verify.mjs)
// src/match.ts 의 evaluate/rankCandidates 와 동일 알고리즘을 옮겨 실데이터 픽스처로 검증.
const INCOME_BANDS = ["JA0201", "JA0202", "JA0203", "JA0204", "JA0205"];

function evaluate(svc, cond, p) {
  const reasons = []; let score = 0;
  if (cond) {
    const a0 = cond.JA0110, a1 = cond.JA0111;
    if (p.age != null && (a0 != null || a1 != null)) {
      if ((a0 != null && p.age < a0) || (a1 != null && p.age > a1))
        return { eligible: false, score: 0, reasons: ["연령 범위 밖"] };
      reasons.push(`연령 ${a0 ?? 0}~${a1 ?? "∞"} 충족`); score += 1;
    }
    if (p.gender) {
      const hasM = cond.JA0101 === "Y", hasF = cond.JA0102 === "Y";
      if (hasM || hasF) { const ok = p.gender === "M" ? hasM : hasF; if (!ok) return { eligible: false, score: 0, reasons: ["성별 비대상"] }; }
    }
    const incomeRestricted = INCOME_BANDS.some((b) => cond[b] === "Y");
    if (incomeRestricted && p.income != null) {
      if (cond[INCOME_BANDS[p.income]] !== "Y") return { eligible: false, score: 0, reasons: ["소득 비대상"] };
      reasons.push("소득 충족"); score += 1;
    }
    for (const t of p.traits ?? []) if (cond[t] === "Y") { score += 3; reasons.push(`특성:${t}`); }
  }
  if (p.field && (svc.서비스분야 ?? "").includes(p.field)) { score += 2; reasons.push("분야"); }
  if (p.region) { const blob = `${svc.소관기관명 ?? ""} ${svc.접수기관 ?? ""}`; if (blob.includes(p.region)) { score += 2; reasons.push("지역"); } }
  return { eligible: true, score, reasons };
}
function rankCandidates(services, condById, p, limit = 20) {
  const out = [];
  for (const s of services) {
    const r = evaluate(s, condById.get(s.서비스ID), p);
    if (!r.eligible) continue;
    out.push({ 서비스명: s.서비스명, score: r.score, reasons: r.reasons });
  }
  out.sort((a, b) => b.score - a.score || a.서비스명.localeCompare(b.서비스명));
  return out.slice(0, limit);
}

let pass = 0, fail = 0;
const check = (n, c) => { if (c) { pass++; console.log("  ✓", n); } else { fail++; console.error("  ✗", n); } };

// 실데이터 픽스처(2026-05-31 캡처) + 합성
const 유아학비 = { 서비스ID: "000000465790", JA0110: 3, JA0111: 5, JA0201: "Y", JA0202: "Y", JA0203: "Y", JA0204: "Y", JA0205: "Y" };
const 근로장려금 = { 서비스ID: "105100000001", JA0110: 18, JA0111: 65, JA0201: "Y", JA0202: "Y", JA0203: "Y", JA0204: "Y", JA0205: "Y" };
const 임산부 = { 서비스ID: "T-PREG", JA0302: "Y" };
const 창업 = { 서비스ID: "T-START", JA1101: "Y", JA0201: "Y" };
const S = (id, 명, e = {}) => ({ 서비스ID: id, 서비스명: 명, ...e });

console.log("[verify] 매칭 룰 검증");
check("5세 → 유아학비(3~5) 적합", evaluate(S("000000465790", "유아학비"), 유아학비, { age: 5 }).eligible);
check("35세 → 유아학비 부적합", !evaluate(S("000000465790", "유아학비"), 유아학비, { age: 35 }).eligible);
check("35세 → 근로장려금(18~65) 적합", evaluate(S("105100000001", "근로장려금"), 근로장려금, { age: 35 }).eligible);
check("70세 → 근로장려금 부적합", !evaluate(S("105100000001", "근로장려금"), 근로장려금, { age: 70 }).eligible);
check("소득101~200%(3) → 창업(0~50%) 부적합", !evaluate(S("T-START", "창업"), 창업, { age: 40, income: 3, traits: ["JA1101"] }).eligible);
check("소득0~50%(0) → 창업 적합", evaluate(S("T-START", "창업"), 창업, { age: 40, income: 0, traits: ["JA1101"] }).eligible);
const r = evaluate(S("T-PREG", "임산부교통비"), 임산부, { age: 30, traits: ["JA0302"] });
check("임산부 특성 가점(score≥3)", r.eligible && r.score >= 3);
const ranked = rankCandidates(
  [S("105100000001", "근로·자녀장려금"), S("T-PREG", "임산부 교통비", { 소관기관명: "경기도", 서비스분야: "임신·출산" })],
  new Map([["105100000001", 근로장려금], ["T-PREG", 임산부]]),
  { age: 30, traits: ["JA0302"], field: "임신", region: "경기" }, 10);
check("랭킹 1위=임산부 교통비", ranked[0]?.서비스명 === "임산부 교통비");
console.log(`[verify] ${pass} pass / ${fail} fail`);
process.exit(fail ? 1 : 0);
