// 보조금24 (gov24 v3) 클라이언트 — api.odcloud.kr
// 개인정보 미수집. serviceKey는 환경변수로만.

const BASE = "https://api.odcloud.kr/api/gov24/v3";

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

async function call<T>(path: string, params: Record<string, string | number> = {}): Promise<ApiResp<T>> {
  const u = new URL(BASE + path);
  u.searchParams.set("serviceKey", serviceKey());
  u.searchParams.set("returnType", "JSON");
  for (const [k, v] of Object.entries(params)) u.searchParams.set(k, String(v));
  const res = await fetch(u, { headers: { accept: "application/json" } });
  if (!res.ok) throw new Error(`gov24 ${path} HTTP ${res.status}`);
  return (await res.json()) as ApiResp<T>;
}

export const serviceList = (page = 1, perPage = 100, cond: Record<string, string> = {}) =>
  call<Service>("/serviceList", { page, perPage, ...cond });

export const serviceDetail = (서비스ID: string) =>
  call<Record<string, unknown>>("/serviceDetail", { page: 1, perPage: 1, "cond[서비스ID::EQ]": 서비스ID });

export const supportConditions = (page = 1, perPage = 100) =>
  call<Conditions>("/supportConditions", { page, perPage });

export const supportConditionById = (서비스ID: string) =>
  call<Conditions>("/supportConditions", { page: 1, perPage: 1, "cond[서비스ID::EQ]": 서비스ID });
