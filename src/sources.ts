// 멀티 소스 어댑터 — gov24(검증됨) + 복지로/온통청년(DRAFT, 활용신청 승인 후 검증 필요)
// 모든 소스를 공통 Service 형태로 정규화해 같은 매칭 엔진에 흘려보낸다.
// ⚠️ 복지로/온통청년은 응답 스키마 미검증 — 활용신청 승인 후 필드 매핑을 실데이터로 확정할 것.
import type { Service } from "./gov24.js";

export interface SourceMeta { source: string; baseUrl: string; envKey: string; verified: boolean; }

export const SOURCES: Record<string, SourceMeta> = {
  gov24: { source: "gov24", baseUrl: "https://api.odcloud.kr/api/gov24/v3", envKey: "DATA_GO_KR_BOJOGUM_KEY", verified: true },
  // 복지로 중앙부처 복지서비스 (data.go.kr 15090532, 한국사회보장정보원)
  bokjiro: { source: "bokjiro", baseUrl: "https://api.odcloud.kr/api/...TBD", envKey: "DATA_GO_KR_BOKJIRO_KEY", verified: false },
  // 온통청년 청년정책 (data.go.kr 15143273)
  youth: { source: "youth", baseUrl: "https://api.odcloud.kr/api/...TBD", envKey: "DATA_GO_KR_YOUTH_KEY", verified: false },
};

// 복지로 응답(예상 필드) → 공통 Service. 활용신청 승인 후 실제 키로 확정.
export function normalizeBokjiro(raw: Record<string, unknown>): Service {
  return {
    서비스ID: String(raw.servId ?? raw.서비스ID ?? raw.WLF_INFO_ID ?? ""),
    서비스명: String(raw.servNm ?? raw.서비스명 ?? ""),
    지원대상: raw.trgterIndvdlArray as string | undefined,
    지원내용: raw.alwServCn as string | undefined,
    선정기준: raw.slctCritCn as string | undefined,
    신청방법: raw.aplyMtdCn as string | undefined,
    소관기관명: raw.jurMnofNm as string | undefined,
    상세조회URL: raw.servDtlLink as string | undefined,
    서비스분야: raw.intrsThemaArray as string | undefined,
  };
}

// 온통청년 응답(예상 필드) → 공통 Service. 활용신청 승인 후 실제 키로 확정.
export function normalizeYouth(raw: Record<string, unknown>): Service {
  return {
    서비스ID: String(raw.plcyNo ?? raw.bizId ?? ""),
    서비스명: String(raw.plcyNm ?? raw.polyBizSjnm ?? ""),
    지원대상: raw.sprtTrgtCn as string | undefined,
    지원내용: raw.plcySprtCn as string | undefined,
    신청방법: raw.plcyAplyMthdCn as string | undefined,
    소관기관명: raw.operInstCdNm as string | undefined,
    상세조회URL: raw.aplyUrlAddr as string | undefined,
    서비스분야: raw.plcyKywdNm as string | undefined,
  };
}

// TODO(활용신청 승인 후):
//  1) 복지로/온통청년 엔드포인트·파라미터 확정 (baseUrl)
//  2) 실호출 1건으로 위 매핑 키 검증·수정
//  3) ingest.ts 에 소스 루프 추가 → subsidy_services(source=bokjiro/youth) 적재
//  4) 두 소스는 JA 코드 미제공 → 연령/소득은 본문 파싱 또는 분야·키워드 매칭으로 대체
