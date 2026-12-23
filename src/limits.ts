// 서버 보호용 제한값과 카운터. 모든 값은 환경 변수로 조절할 수 있다(양의 정수만 인정, 아니면 기본값).

function envInt(name: string, fallback: number): number {
  const raw = process.env[name]?.trim();
  return raw && /^[1-9]\d{0,8}$/.test(raw) ? Number(raw) : fallback;
}

// IP당 값은 서버 전체 값보다 충분히 작게 둔다(한 곳이 전체 몫을 다 쓰지 못하게).
// 다만 원격 커넥터는 여러 사용자가 같은 IP로 올 수 있어 한 사람 기준보다는 넉넉하게 잡는다.
export const LIMITS = {
  /** /mcp 메시지 */
  requestsPerMinute: envInt("RATE_LIMIT_PER_MIN", 60),

  /** 검색 */
  searchPerMinute: envInt("SEARCH_PER_MIN", 300),
  searchPerMinuteIp: envInt("SEARCH_PER_MIN_IP", 30),

  /** 상세 조회 중 data.go.kr을 실제로 부르는 것 (캐시로 답하면 세지 않는다) */
  detailPerMinute: envInt("UPSTREAM_DETAIL_PER_MIN", 20),
  detailPerMinuteIp: envInt("UPSTREAM_DETAIL_PER_MIN_IP", 5),
  detailPerDayIp: envInt("UPSTREAM_DETAIL_PER_DAY_IP", 200),
  /** data.go.kr 호출 전체 (하루, KST) */
  upstreamPerDay: envInt("UPSTREAM_DAILY_LIMIT", 2000),
  upstreamTimeoutMs: envInt("UPSTREAM_TIMEOUT_MS", 10_000),
  /** 목록 전체 적재는 한 쪽이 커서 오래 걸릴 수 있다 */
  upstreamListTimeoutMs: envInt("UPSTREAM_LIST_TIMEOUT_MS", 60_000),

  /** 검색 로그 저장 */
  logPerDay: envInt("SEARCH_LOG_PER_DAY", 1000),
  logPerMinute: envInt("SEARCH_LOG_PER_MIN", 20),
  logPerMinuteIp: envInt("SEARCH_LOG_PER_MIN_IP", 5),
  logPerDayIp: envInt("SEARCH_LOG_PER_DAY_IP", 300),

  /** 상세 조회 캐시 ("결과 없음"은 짧게만 기억한다) */
  detailCacheEntries: envInt("DETAIL_CACHE_MAX", 500),
  detailCacheTtlMs: envInt("DETAIL_CACHE_TTL_SEC", 6 * 60 * 60) * 1000,
  detailMissTtlMs: 10 * 60 * 1000,

  dbTimeoutMs: 60_000,
} as const;

/** 도구 입력 최대 길이·개수 */
export const INPUT = {
  text: 100,       // field, region
  trait: 50,       // 특성 라벨 1개
  traits: 50,      // 특성 개수 (전체 라벨·코드 수보다 많음)
  serviceId: 64,
} as const;

/** 검색 로그 한 행에 남기는 최대 길이·개수 */
export const LOG_ROW = { text: 20, traits: 10 } as const;

/** HTTP 본문 최대 크기, 한 요청에 묶을 수 있는 메시지 수, 형식 검사 전에 걸러낼 배열 길이 */
export const BODY_LIMIT = "32kb";
export const MAX_BATCH = 5;
export const MAX_RAW_TRAITS = 200;

export class LimitError extends Error {}

/** 고정 구간 카운터: 같은 구간(windowKey) 안에서 id마다 max번까지만 허용 */
export class WindowCounter {
  private window: number | null = null;
  private readonly used = new Map<string, number>();
  constructor(private readonly max: number, private readonly windowKey: (now: number) => number) {}

  has(id = "", now = Date.now()): boolean {
    const w = this.windowKey(now);
    if (w !== this.window) { this.window = w; this.used.clear(); }
    return (this.used.get(id) ?? 0) < this.max;
  }

  tryTake(id = "", now = Date.now()): boolean {
    if (!this.has(id, now)) return false;
    this.used.set(id, (this.used.get(id) ?? 0) + 1);
    return true;
  }
}

/**
 * 서버 전체 카운터와 IP별 카운터를 함께 쓴다. 하나라도 남지 않으면 어느 것도 차감하지 않는다.
 * client가 없으면(로컬 stdio) IP별 제한은 건너뛴다.
 */
export function takeAll(total: WindowCounter[], perClient: WindowCounter[], client?: string): boolean {
  const now = Date.now();
  const mine = client === undefined ? [] : perClient;
  if (!total.every((c) => c.has("", now)) || !mine.every((c) => c.has(client, now))) return false;
  for (const c of total) c.tryTake("", now);
  for (const c of mine) c.tryTake(client, now);
  return true;
}

export const perMinute = (now: number) => Math.floor(now / 60_000);
export const perKstDay = (now: number) => Math.floor((now + 9 * 3_600_000) / 86_400_000);

/** 항목 수와 보관 시간에 상한이 있는 캐시 (가장 오래 안 쓴 항목부터 버림) */
export class TtlCache<V> {
  private readonly map = new Map<string, { value: V; expires: number }>();
  constructor(private readonly maxEntries: number) {}

  get(key: string, now = Date.now()): V | undefined {
    const hit = this.map.get(key);
    if (!hit) return undefined;
    this.map.delete(key);
    if (hit.expires <= now) return undefined;
    this.map.set(key, hit);
    return hit.value;
  }

  set(key: string, value: V, ttlMs: number, now = Date.now()): void {
    this.map.delete(key);
    this.map.set(key, { value, expires: now + ttlMs });
    while (this.map.size > this.maxEntries) this.map.delete(this.map.keys().next().value as string);
  }

  get size(): number { return this.map.size; }
}
