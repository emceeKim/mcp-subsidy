// 데이터 로더 — 우선순위: Supabase(subsidy_) → 없으면 라이브 API(부분 cap).
// 운영: 야간 배치(ingest.ts)로 Supabase 전량 적재 후, 서버는 DB만 조회.
import { serviceList, supportConditions, type Service, type Conditions } from "./gov24.js";
import { db, T, hasDb } from "./db.js";

export interface Dataset {
  svc: Map<string, Service>;
  cond: Map<string, Conditions>;
  loadedAt: number;
}

// --- 라이브 API 적재 (DB 미설정 시 폴백, 페이지 cap) ---
export async function loadLive(maxPages = 10, perPage = 100): Promise<Dataset> {
  const svc = new Map<string, Service>();
  const cond = new Map<string, Conditions>();
  for (let p = 1; p <= maxPages; p++) {
    const r = await serviceList(p, perPage);
    for (const s of r.data) svc.set(s.서비스ID, s);
    if (r.data.length < perPage) break;
  }
  for (let p = 1; p <= maxPages; p++) {
    const r = await supportConditions(p, perPage);
    for (const c of r.data) cond.set(c.서비스ID, c);
    if (r.data.length < perPage) break;
  }
  return { svc, cond, loadedAt: Date.now() };
}

// --- Supabase 적재 (운영 경로) ---
export async function loadFromDb(): Promise<Dataset> {
  const svc = new Map<string, Service>();
  const cond = new Map<string, Conditions>();
  const PAGE = 1000;
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await db().from(T.services).select("*").range(from, from + PAGE - 1);
    if (error) throw new Error(`services select: ${error.message}`);
    for (const r of data as Record<string, unknown>[]) {
      svc.set(r.service_id as string, {
        서비스ID: r.service_id as string, 서비스명: r.name as string,
        지원대상: r.target as string, 선정기준: r.criteria as string, 지원내용: r.content as string,
        지원유형: r.support_type as string, 신청방법: r.apply_method as string, 신청기한: r.deadline as string,
        상세조회URL: r.detail_url as string, 소관기관명: r.agency as string, 소관기관유형: r.agency_type as string,
        사용자구분: r.user_type as string, 서비스분야: r.field as string, 접수기관: r.receipt_org as string,
        전화문의: r.phone as string,
      });
    }
    if (data.length < PAGE) break;
  }
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await db().from(T.conditions).select("*").range(from, from + PAGE - 1);
    if (error) throw new Error(`conditions select: ${error.message}`);
    for (const r of data as Record<string, unknown>[]) {
      const c: Conditions = { 서비스ID: r.service_id as string, JA0110: r.age_min as number, JA0111: r.age_max as number };
      for (const f of (r.flags as string[]) ?? []) c[f] = "Y";
      cond.set(r.service_id as string, c);
    }
    if (data.length < PAGE) break;
  }
  return { svc, cond, loadedAt: Date.now() };
}

// 서버용 캐시 (TTL 6시간) — DB 우선
let _cache: Dataset | null = null;
const TTL = 6 * 60 * 60 * 1000;
export async function getDataset(): Promise<Dataset> {
  if (_cache && Date.now() - _cache.loadedAt < TTL) return _cache;
  _cache = hasDb() ? await loadFromDb() : await loadLive(10, 100);
  return _cache;
}
