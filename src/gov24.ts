// 보조금24 (gov24 v3) 클라이언트 — api.odcloud.kr
// 개인정보 미수집. serviceKey는 환경변수로만.

import { LIMITS, LimitError, perKstDay, perMinute, takeAll, TtlCache, WindowCounter } from "./limits.js";

const BASE = "https://api.odcloud.kr/api/gov24/v3";

const dailyBudget = new WindowCounter(LIMITS.upstreamPerDay, perKstDay);
const detailTotal = [new WindowCounter(LIMITS.detailPerMinute, perMinute)];
const detailPerClient = [new WindowCounter(LIMITS.detailPerMinuteIp, perMinute), new WindowCounter(LIMITS.detailPerDayIp, perKstDay)];

export interface Service {
  서비스ID: string; 서비스명: string; 서비스목적요약?: string;
  지원대상?: string; 선정기준?: string; 지원내용?: string; 지원유형?: string;
  신청방법?: string; 신청기한?: string; 상세조회URL?: string;
  소관기관명?: string; 소관기관유형?: string; 사용자구분?: string; 서비스분야?: string;
  접수기관?: string; 전화문의?: string;
  [k: string]: unknown;
}
export interface Conditions { 서비스ID: string; 서비스명?: string; [k: string]: unknown; }
interface ApiResp<T> { page: number; perPage: number; totalCount: number; currentCount: number; matchCount: number; data: T[]; }

function serviceKey(): string {
  const k = process.env.DATA_GO_KR_BOJOGUM_KEY;
  if (!k) throw new Error("환경변수 DATA_GO_KR_BOJOGUM_KEY 미설정");
  return k;
}

async function call<T>(path: string, params: Record<string, string | number> = {}, timeoutMs: number = LIMITS.upstreamTimeoutMs): Promise<ApiResp<T>> {
  const u = new URL(BASE + path);
  u.searchParams.set("serviceKey", serviceKey());
  u.searchParams.set("returnType", "JSON");
  for (const [k, v] of Object.entries(params)) u.searchParams.set(k, String(v));
  if (!dailyBudget.tryTake()) throw new LimitError("보조금24 조회 한도에 도달했습니다.");
  const res = await fetch(u, {
    headers: { accept: "application/json" },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) throw new Error(`gov24 ${path} HTTP ${res.status}`);
  return (await res.json()) as ApiResp<T>;
}

export const serviceList = (page = 1, perPage = 100, cond: Record<string, string> = {}) =>
  call<Service>("/serviceList", { page, perPage, ...cond }, LIMITS.upstreamListTimeoutMs);

type Detail = Record<string, unknown>;
const detailCache = new TtlCache<Detail | null>(LIMITS.detailCacheEntries);
const detailInFlight = new Map<string, Promise<Detail | null>>();

// 상세 1건 (없으면 null). 캐시에 있으면 외부를 부르지 않고, 같은 ID의 동시 요청은 한 번만 부른다.
// 서비스ID는 호출하는 쪽에서 적재된 목록에 있는 값인지 먼저 확인해야 한다.
export async function serviceDetail(서비스ID: string, client?: string): Promise<Detail | null> {
  const cached = detailCache.get(서비스ID);
  if (cached !== undefined) return cached;
  const pending = detailInFlight.get(서비스ID);
  if (pending) return pending;
  if (!takeAll(detailTotal, detailPerClient, client)) throw new LimitError("상세 조회 요청이 많습니다.");

  const p = call<Detail>("/serviceDetail", { page: 1, perPage: 1, "cond[서비스ID::EQ]": 서비스ID })
    .then((r) => {
      const d = r.data?.[0] ?? null;
      detailCache.set(서비스ID, d, d ? LIMITS.detailCacheTtlMs : LIMITS.detailMissTtlMs);
      return d;
    })
    .finally(() => detailInFlight.delete(서비스ID));
  detailInFlight.set(서비스ID, p);
  return p;
}

export const supportConditions = (page = 1, perPage = 100) =>
  call<Conditions>("/supportConditions", { page, perPage }, LIMITS.upstreamListTimeoutMs);

export const supportConditionById = (서비스ID: string) =>
  call<Conditions>("/supportConditions", { page: 1, perPage: 1, "cond[서비스ID::EQ]": 서비스ID });
