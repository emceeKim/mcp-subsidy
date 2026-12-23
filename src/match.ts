// 룰 기반 자격 매칭 — LLM 미사용 (실시간 비용 0)
// 하드필터(연령·성별·소득) + 가점(특성·분야·지역) 으로 후보를 점수화.
import { INCOME_BANDS, jaLabel, TRAIT_KEYWORDS } from "./codebook.js";
import type { Service, Conditions } from "./gov24.js";

// 전국 단위 사업(지역 무관 적용) — 지역 하드필터에서 제외하고 항상 통과
const NATIONAL_AGENCY = new Set(["중앙행정기관", "공공기관"]);

// 인적 대상 플래그(성별·개인·가구·사업특성) 개수 — 많을수록 "대상 제한 없음(전체 대상)"
function personFlagCount(cond: Conditions): number {
  let n = 0;
  for (const k of Object.keys(cond)) {
    if (cond[k] === "Y" && /^JA(01|03|04|11|12)\d\d$/.test(k)) n++;
  }
  return n;
}

export interface Profile {
  age?: number;                 // 연령(연령대 대표값)
  income?: 0 | 1 | 2 | 3 | 4;   // 중위소득 구간 인덱스 (INCOME_BANDS)
  gender?: "M" | "F";
  traits?: string[];            // 선택한 특성 JA코드 (예: ["JA0302"])
  field?: string;               // 관심 서비스분야 키워드
  region?: string;              // 지역 키워드 (소관기관명/접수기관)
}

export interface MatchResult {
  eligible: boolean;
  score: number;
  reasons: string[];
}

export function evaluate(svc: Service, cond: Conditions | undefined, p: Profile): MatchResult {
  const reasons: string[] = [];
  let score = 0;

  if (cond) {
    // --- 연령 하드필터 ---
    const a0 = cond.JA0110 as number | null | undefined;
    const a1 = cond.JA0111 as number | null | undefined;
    if (p.age != null && (a0 != null || a1 != null)) {
      if ((a0 != null && p.age < a0) || (a1 != null && p.age > a1)) {
        return { eligible: false, score: 0, reasons: [`연령 범위(${a0 ?? 0}~${a1 ?? "∞"}) 밖`] };
      }
      reasons.push(`연령 ${a0 ?? 0}~${a1 ?? "∞"} 충족`);
      score += 1;
    }

    // --- 성별 하드필터 ---
    if (p.gender) {
      const hasM = cond.JA0101 === "Y", hasF = cond.JA0102 === "Y";
      if (hasM || hasF) {
        const ok = p.gender === "M" ? hasM : hasF;
        if (!ok) return { eligible: false, score: 0, reasons: ["성별 비대상"] };
      }
    }

    // --- 소득 하드필터: 서비스가 소득을 제한하면 사용자 구간이 포함돼야 ---
    const incomeRestricted = INCOME_BANDS.some((b) => cond[b] === "Y");
    if (incomeRestricted && p.income != null) {
      if (cond[INCOME_BANDS[p.income]] !== "Y") {
        return { eligible: false, score: 0, reasons: ["소득 구간 비대상"] };
      }
      reasons.push("소득 구간 충족");
      score += 1;
    }

    // --- 특성 가점 (특화도 가중 + 이름/분야 부스트) ---
    // 플래그만 보면 "전체 대상" 사업이 모든 특성에 걸리므로, ① 서비스명/분야에 특성 키워드가
    // 있으면 강하게 부스트(진짜 타깃) ② 플래그가 잔뜩 박힌 사업은 가점 축소(오해 소지 근거 제거).
    const hits = (p.traits ?? []).filter((t) => cond[t] === "Y");
    const pf = hits.length ? personFlagCount(cond) : 0;
    const nameBlob = hits.length ? `${svc.서비스명 ?? ""} ${svc.서비스분야 ?? ""}` : "";
    for (const t of hits) {
      const kw = (TRAIT_KEYWORDS[t] ?? []).find((k) => nameBlob.includes(k));
      if (kw) { score += 5; reasons.push(`특성 직접 대상: ${jaLabel(t)}(${kw})`); }
      else if (pf <= 5) { score += 3; reasons.push(`특성 일치: ${jaLabel(t)}`); }
      else if (pf <= 14) { score += 1.5; reasons.push(`특성 가능: ${jaLabel(t)}`); }
      else { score += 0.3; } // 전체 대상 사업 — 약한 가점, 오해 소지 근거 생략
    }
  }

  // --- 분야 가점 ---
  if (p.field && (svc.서비스분야 ?? "").includes(p.field)) {
    score += 2; reasons.push(`분야 일치: ${p.field}`);
  }
  // --- 지역 하드필터: 지자체 사업은 지역 일치 필수, 중앙/공공기관 사업은 전국이라 통과 ---
  if (p.region) {
    const isLocal = !NATIONAL_AGENCY.has(svc.소관기관유형 ?? "");
    if (isLocal) {
      const blob = `${svc.소관기관명 ?? ""} ${svc.접수기관 ?? ""}`;
      const root = p.region.slice(0, 2); // 도/광역 루트 (제주시→제주, 경기도→경기)
      const hit = blob.includes(p.region) || (root.length === 2 && blob.includes(root));
      if (!hit) return { eligible: false, score: 0, reasons: [`지역(${p.region}) 비대상`] };
      score += 2; reasons.push(`지역 일치: ${p.region}`);
    }
  }

  return { eligible: true, score, reasons };
}

export interface Candidate {
  서비스ID: string; 서비스명: string; 지원내용?: string; 지원유형?: string;
  소관기관명?: string; 서비스분야?: string; 신청방법?: string; 신청기한?: string;
  상세조회URL?: string; score: number; reasons: string[];
}

// 이름 비교는 String.prototype.localeCompare와 같은 기준
const collator = new Intl.Collator();

// 서비스 목록 + 조건맵 + 프로필 → 적합 후보를 점수 내림차순으로 반환 (점수가 같으면 이름순, 그다음 목록순)
// 상위 limit건만 들고 가며 고른다. 결과는 전체를 정렬해 앞에서 자른 것과 같다.
export function rankCandidates(
  services: Iterable<Service>,
  condById: Map<string, Conditions>,
  p: Profile,
  limit = 20,
): Candidate[] {
  const top: { s: Service; r: MatchResult }[] = [];
  if (limit < 1) return [];
  for (const s of services) {
    const r = evaluate(s, condById.get(s.서비스ID), p);
    if (!r.eligible) continue;
    const before = (x: { s: Service; r: MatchResult }) =>
      r.score !== x.r.score ? r.score > x.r.score : collator.compare(s.서비스명, x.s.서비스명) < 0;
    if (top.length === limit && !before(top[limit - 1])) continue;
    let lo = 0, hi = top.length; // 같은 순위면 먼저 나온 것이 앞
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (before(top[mid])) hi = mid; else lo = mid + 1;
    }
    top.splice(lo, 0, { s, r });
    if (top.length > limit) top.pop();
  }
  return top.map(({ s, r }) => ({
    서비스ID: s.서비스ID, 서비스명: s.서비스명,
    지원내용: s.지원내용, 지원유형: s.지원유형, 소관기관명: s.소관기관명,
    서비스분야: s.서비스분야, 신청방법: s.신청방법, 신청기한: s.신청기한,
    상세조회URL: s.상세조회URL, score: r.score, reasons: r.reasons,
  }));
}
