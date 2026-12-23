// HTTP 서버 통합 시험 — 실행: npm run test:http
// 빌드된 서버를 127.0.0.1에 띄우고 가짜 환경 변수·가짜 외부 API로 확인한다. 실제 키와 인터넷이 필요 없다.
import { test, before, after, afterEach } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { fileURLToPath } from "node:url";
import { TtlCache, WindowCounter, perKstDay, takeAll } from "../dist/limits.js";
import { evaluate, rankCandidates } from "../dist/match.js";

const root = fileURLToPath(new URL("..", import.meta.url));
const fake = { detail: 0, list: 0, servicesSelect: 0, logs: [], logMode: "ok", detailMode: "ok", dbMode: "ok" };
const IDS = Array.from({ length: 30 }, (_, i) => `D${i}`);
let fakeServer, fakeOrigin, child;

const listen = (s) => new Promise((ok) => s.listen(0, "127.0.0.1", () => ok(s.address().port)));

before(async () => {
  fakeServer = createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      const u = new URL(req.url, "http://x");
      const json = (v, status = 200) => { res.writeHead(status, { "content-type": "application/json" }); res.end(JSON.stringify(v)); };
      if (u.pathname.endsWith("/serviceDetail")) {
        fake.detail++;
        if (fake.detailMode === "hang") return;
        if (fake.detailMode === "error") return json({}, 500);
        const id = u.searchParams.get("cond[서비스ID::EQ]");
        return setTimeout(() => json({ data: id.startsWith("NONE") ? [] : [{ 서비스ID: id, 서비스명: "가짜 상세" }] }), 30);
      }
      if (u.pathname.endsWith("/serviceList") || u.pathname.endsWith("/supportConditions")) { fake.list++; return json({ data: [] }); }
      if (u.pathname === "/rest/v1/subsidy_services") {
        fake.servicesSelect++;
        if (fake.dbMode === "error") return json({ message: "x" }, 500);
        return setTimeout(() => json([
          { service_id: "S1", name: "임산부 교통비 지원", agency: "경기도", agency_type: "시도", field: "임신·출산", detail_url: "https://example.invalid/S1" },
          { service_id: "S2", name: "전국 지원", agency: "중앙", agency_type: "중앙행정기관", field: "생활안정" },
          // 상세 조회용 ID. 지역 검색 결과에는 나오지 않는다
          ...[...IDS, "NONE"].map((id) => ({ service_id: id, name: `상세용 ${id}`, content: "기본 내용", agency: "다른곳", agency_type: "시군구" })),
        ]), 50);
      }
      if (u.pathname === "/rest/v1/subsidy_conditions") return json([{ service_id: "S1", age_min: null, age_max: null, flags: ["JA0302"] }]);
      if (u.pathname === "/rest/v1/subsidy_searches") {
        fake.logs.push(JSON.parse(body));
        if (fake.logMode === "hang") return;
        return fake.logMode === "error" ? json({ message: "x" }, 500) : json(null, 201);
      }
      json({}, 404);
    });
  });
  fakeOrigin = `http://127.0.0.1:${await listen(fakeServer)}`;
});
after(() => { fakeServer.closeAllConnections(); fakeServer.close(); });

afterEach(async () => {
  if (!child) return;
  const done = new Promise((ok) => child.once("exit", ok));
  child.kill();
  await done;
  child = null;
});

async function start(env = {}) {
  Object.assign(fake, { detail: 0, list: 0, servicesSelect: 0, logs: [], logMode: "ok", detailMode: "ok", dbMode: "ok" });
  const probe = createServer();
  const port = await listen(probe);
  await new Promise((ok) => probe.close(ok));
  child = spawn(process.execPath, ["--import", "./test/fake-fetch.mjs", "dist/http.js"], {
    cwd: root,
    env: {
      PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, NODE_ENV: "production",
      HOST: "127.0.0.1", PORT: String(port), FLY_APP_NAME: "test", TEST_FAKE_ORIGIN: fakeOrigin,
      DATA_GO_KR_BOJOGUM_KEY: "fake", SUPABASE_URL: fakeOrigin, SUPABASE_SERVICE_ROLE_KEY: "fake", ...env,
    },
    stdio: ["ignore", "ignore", "pipe"],
  });
  const srv = { url: `http://127.0.0.1:${port}`, err: "" };
  await new Promise((ok, no) => {
    child.stderr.on("data", (d) => { srv.err += d; if (srv.err.includes("listening")) ok(); });
    child.once("exit", (c) => no(new Error(`서버 종료 ${c}: ${srv.err}`)));
  });
  srv.post = (body, headers = {}) => fetch(`${srv.url}/mcp`, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json, text/event-stream", "fly-client-ip": "198.51.100.1", ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
  srv.rpc = async (method, params, headers) => {
    const r = await srv.post({ jsonrpc: "2.0", id: 1, method, params }, headers);
    assert.equal(r.status, 200);
    const text = await r.text();
    return JSON.parse(text.startsWith("{") ? text : text.split("\n").find((l) => l.startsWith("data: ")).slice(6));
  };
  srv.call = async (name, args, headers) => (await srv.rpc("tools/call", { name, arguments: args }, headers)).result;
  return srv;
}
const rejected = (r) => r.isError === true && /too_big|Too big|at most/i.test(r.content[0].text);

test("도구 이름·입력 형식 유지, 정상 호출", async () => {
  const s = await start();
  assert.equal((await fetch(`${s.url}/healthz`)).status, 200);
  const init = await s.rpc("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "1" } });
  assert.equal(init.result.serverInfo.name, "subsidy-mcp");
  const { tools } = (await s.rpc("tools/list", {})).result;
  const props = Object.fromEntries(tools.map((t) => [t.name, Object.keys(t.inputSchema.properties ?? {})]));
  assert.deepEqual(props, {
    search_subsidy: ["age", "income", "gender", "traits", "field", "region", "limit"],
    get_subsidy_detail: ["service_id"],
    next_question: ["age", "income", "traits", "region"],
    list_traits: [],
  });
  assert.deepEqual(tools.find((t) => t.name === "get_subsidy_detail").inputSchema.required, ["service_id"]);
  const r = await s.call("search_subsidy", { age: 33, traits: ["임산부"], field: "임신", region: "경기" });
  assert.match(r.content[0].text, /^후보 2건 \(적합도순\)\n\n1\. 임산부 교통비 지원/);
  assert.match((await s.call("list_traits", {})).content[0].text, /JA0302/);
  assert.match((await s.call("next_question", {})).content[0].text, /연령대/);
  assert.match((await s.call("get_subsidy_detail", { service_id: "S1" })).content[0].text, /가짜 상세/);
});

test("IP당 횟수 제한: 초과하면 429, 다른 IP와 healthz는 정상", async () => {
  const s = await start({ RATE_LIMIT_PER_MIN: "3" });
  for (let i = 0; i < 3; i++) await s.call("list_traits", {});
  // 다른 헤더를 바꿔도 같은 접속 IP면 계속 막힌다
  const r = await s.post({ jsonrpc: "2.0", id: 1, method: "tools/list" }, { "x-forwarded-for": "203.0.113.50" });
  assert.equal(r.status, 429);
  assert.ok(r.headers.get("retry-after"));
  assert.equal((await r.json()).error.code, -32029);
  await s.call("list_traits", {}, { "fly-client-ip": "198.51.100.2" });
  assert.equal((await fetch(`${s.url}/healthz`)).status, 200);
  assert.doesNotMatch(s.err, /ERR_ERL/);
});

test("Fly 밖에서는 Fly-Client-IP를 믿지 않는다", async () => {
  const s = await start({ RATE_LIMIT_PER_MIN: "2", FLY_APP_NAME: "" });
  await s.call("list_traits", {}, { "fly-client-ip": "198.51.100.1" });
  await s.call("list_traits", {}, { "fly-client-ip": "198.51.100.2" });
  assert.equal((await s.post({}, { "fly-client-ip": "198.51.100.3" })).status, 429);
});

test("묶음 요청은 메시지 수만큼 센다", async () => {
  const s = await start({ RATE_LIMIT_PER_MIN: "7" });
  const batch = (n) => Array.from({ length: n }, (_, i) => ({ jsonrpc: "2.0", id: i, method: "tools/call", params: { name: "list_traits", arguments: {} } }));
  assert.equal((await s.post(batch(6))).status, 400);
  const ok = await s.post(batch(5)); await ok.text();
  assert.equal(ok.status, 200);
  assert.equal((await s.post(batch(2))).status, 429);
});

test("큰 본문은 413, 잘못된 JSON은 400", async () => {
  const s = await start();
  const big = await s.post({ jsonrpc: "2.0", id: 1, method: "tools/list", params: { x: "a".repeat(70_000) } });
  assert.equal(big.status, 413);
  assert.equal((await big.json()).jsonrpc, "2.0");
  const bad = await s.post("{");
  assert.equal(bad.status, 400);
  assert.doesNotMatch(await bad.text(), /node_modules|\bat /);
});

test("긴 입력은 거부하고 외부 호출·로그가 없다", async () => {
  const s = await start();
  for (const args of [{ field: "가".repeat(101) }, { region: "가".repeat(101) }, { traits: ["가".repeat(51)] }, { traits: Array(51).fill("임산부") }])
    assert.ok(rejected(await s.call("search_subsidy", args)), JSON.stringify(args).slice(0, 40));
  assert.ok(rejected(await s.call("next_question", { region: "가".repeat(101) })));
  assert.ok(rejected(await s.call("next_question", { traits: Array(51).fill("a") })));
  assert.ok(rejected(await s.call("get_subsidy_detail", { service_id: "1".repeat(65) })));
  assert.equal((await s.post({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "search_subsidy", arguments: { traits: Array(5000).fill(1) } } })).status, 400);
  assert.equal(fake.detail, 0);
  assert.equal(fake.logs.length, 0);
  const max = await s.call("search_subsidy", { field: "가".repeat(100), region: "경기", traits: Array(50).fill("가".repeat(50)) });
  assert.ok(!max.isError);
});

test("상세 조회 캐시: 반복·동시·없는 ID", async () => {
  const s = await start();
  const same = await Promise.all(Array.from({ length: 5 }, () => s.call("get_subsidy_detail", { service_id: "S1" })));
  assert.ok(same.every((r) => /가짜 상세/.test(r.content[0].text)));
  await s.call("get_subsidy_detail", { service_id: " S1 " });
  assert.equal(fake.detail, 1);
  for (let i = 0; i < 2; i++) assert.match((await s.call("get_subsidy_detail", { service_id: "NONE" })).content[0].text, /찾지 못했습니다/);
  assert.equal(fake.detail, 2);
  await s.call("get_subsidy_detail", { service_id: "  " });
  assert.equal(fake.detail, 2);
});

const detailOf = (s, id, ip = "198.51.100.1") => s.call("get_subsidy_detail", { service_id: id }, { "fly-client-ip": ip });
const isFull = (r) => !r.isError && /가짜 상세/.test(r.content[0].text);
const isBasic = (r) => !r.isError && /기본 내용/.test(r.content[0].text) && /저장된 기본 정보/.test(r.content[0].text);

test("하루 상한: 넘으면 외부를 부르지 않고 기본 정보로 답한다", async () => {
  const s = await start({ UPSTREAM_DAILY_LIMIT: "2" });
  for (const id of ["D0", "D1"]) assert.ok(isFull(await detailOf(s, id)));
  assert.ok(isBasic(await detailOf(s, "D2", "198.51.100.77"))); // IP를 바꿔도 서버 전체 상한은 같다
  assert.equal(fake.detail, 2);
  assert.ok(isFull(await detailOf(s, "D0"))); // 캐시
  assert.ok(!(await s.call("search_subsidy", { age: 30 })).isError);
});

test("목록에 없는 ID와 변형 ID는 외부를 부르지 않고 상한도 쓰지 않는다", async () => {
  const s = await start({ RATE_LIMIT_PER_MIN: "1000" });
  const ids = [...Array.from({ length: 40 }, (_, i) => `x${i}`), "Ｄ1", "D1\u200b", "0D1", "D1&page=2", "d1", "D1?", "__proto__", "D1\n2", ""];
  for (const id of ids) assert.match((await detailOf(s, id)).content[0].text, /찾지 못했습니다/, JSON.stringify(id));
  assert.equal(fake.detail, 0);
  assert.ok(isFull(await detailOf(s, "D1")));
});

test("상세 조회: 한 IP가 자기 몫을 다 써도 다른 IP는 조회된다", async () => {
  const s = await start();
  for (const id of IDS) assert.ok(!(await detailOf(s, id)).isError);
  assert.equal(fake.detail, 5);
  assert.ok(isBasic(await detailOf(s, "D29")));
  assert.ok(isFull(await detailOf(s, "D29", "198.51.100.2")));
});

test("상세 조회: IP당 하루 상한과 서버 전체 분당 상한", async () => {
  let s = await start({ UPSTREAM_DETAIL_PER_DAY_IP: "2" });
  for (const id of ["D0", "D1", "D2", "D3"]) await detailOf(s, id);
  assert.equal(fake.detail, 2);
  const first = child; const gone = new Promise((ok) => first.once("exit", ok)); first.kill(); await gone;
  s = await start();
  for (const [i, id] of IDS.entries()) await detailOf(s, id, `198.51.100.${i + 1}`);
  assert.equal(fake.detail, 20);
});

test("데이터 적재 실패: 외부를 부르지 않고 오류로 답하며 적재를 연달아 시도하지 않는다", async () => {
  const s = await start();
  fake.dbMode = "error";
  for (let i = 0; i < 4; i++) {
    const r = await detailOf(s, "D1");
    assert.equal(r.isError, true);
    assert.match(r.content[0].text, /준비하지 못했습니다/);
  }
  assert.equal((await s.call("search_subsidy", { age: 30 })).isError, true);
  assert.equal(fake.detail, 0);
  assert.equal(fake.servicesSelect, 1);
});

test("외부 API 지연·오류: 시간 안에 기본 정보로 답하고 실패는 캐시하지 않는다", async () => {
  const s = await start({ UPSTREAM_TIMEOUT_MS: "300" });
  fake.detailMode = "hang";
  const t = Date.now();
  assert.ok(isBasic(await detailOf(s, "D1")));
  assert.ok(Date.now() - t < 3000);
  fake.detailMode = "error";
  assert.ok(isBasic(await detailOf(s, "D1")));
  fake.detailMode = "ok";
  assert.ok(isFull(await detailOf(s, "D1")));
  assert.doesNotMatch(s.err, /serviceKey|fake/);
});

test("검색 로그: 아는 특성만 중복 없이, 짧게 저장", async () => {
  const s = await start();
  await s.call("search_subsidy", { field: "나".repeat(100), region: "경".repeat(100), traits: [...Array(20).fill("임산부"), ...Array(20).fill("모르는값"), "JA0302", "constructor", "다자녀"] });
  await new Promise((ok) => setTimeout(ok, 200));
  const [row] = fake.logs;
  assert.equal(row.field.length, 20);
  assert.equal(row.region.length, 20);
  assert.deepEqual(row.traits, ["임산부", "다자녀"]);
});

test("검색 로그: IP당·하루 저장 상한이 있고, 실패해도 응답", async () => {
  const s = await start({ SEARCH_LOG_PER_DAY: "7" });
  for (const mode of ["error", "hang", "ok", "ok", "ok", "ok", "ok", "ok"]) {
    fake.logMode = mode;
    const t = Date.now();
    assert.ok(!(await s.call("search_subsidy", { age: 30 })).isError);
    assert.ok(Date.now() - t < 2000);
  }
  await new Promise((ok) => setTimeout(ok, 200));
  assert.equal(fake.logs.length, 5); // 한 IP의 분당 몫
  for (let i = 0; i < 5; i++) await s.call("search_subsidy", { age: 30 }, { "fly-client-ip": "198.51.100.9" });
  await new Promise((ok) => setTimeout(ok, 200));
  assert.equal(fake.logs.length, 7); // 하루 전체
});

test("검색: IP당 상한과 서버 전체 상한", async () => {
  const s = await start({ SEARCH_PER_MIN: "5", SEARCH_PER_MIN_IP: "3" });
  const go = async (ip) => (await s.call("search_subsidy", { age: 30 }, { "fly-client-ip": ip })).isError ?? false;
  assert.deepEqual([await go("198.51.100.1"), await go("198.51.100.1"), await go("198.51.100.1"), await go("198.51.100.1")], [false, false, false, true]);
  assert.deepEqual([await go("198.51.100.2"), await go("198.51.100.2"), await go("198.51.100.2")], [false, false, true]);
});

test("같은 특성을 반복해도 한 번 넣은 것과 결과가 같다", async () => {
  const s = await start();
  const one = await s.call("search_subsidy", { traits: ["임산부"] });
  const many = await s.call("search_subsidy", { traits: [...Array(48).fill("임산부"), "JA0302", "모르는값"] });
  assert.deepEqual(many, one);
});

test("상위 후보 고르기는 전체 정렬과 결과가 같다", () => {
  const names = ["가 지원", "나 지원", "Zeta", "alpha", "가 지원", "다자녀 1", "임산부 a"];
  const services = Array.from({ length: 3000 }, (_, i) => ({ 서비스ID: `S${i}`, 서비스명: `${names[(i * 7919) % 7]}${(i * 31) % 40}`, 소관기관유형: "공공기관", 서비스분야: i % 3 ? "생활안정" : "임신·출산" }));
  const cond = new Map(services.map((s, i) => [s.서비스ID, { 서비스ID: s.서비스ID, JA0110: i % 50, JA0302: i % 2 ? "Y" : null, JA0411: i % 5 ? null : "Y" }]));
  for (const p of [{}, { age: 30 }, { age: 30, traits: ["JA0302", "JA0411"] }, { field: "임신", traits: ["JA0302"] }]) {
    const all = services.map((s) => ({ s, r: evaluate(s, cond.get(s.서비스ID), p) })).filter((x) => x.r.eligible)
      .sort((a, b) => b.r.score - a.r.score || a.s.서비스명.localeCompare(b.s.서비스명));
    for (const n of [1, 10, 50, 5000])
      assert.deepEqual(rankCandidates(services, cond, p, n).map((c) => [c.서비스ID, c.score]), all.slice(0, n).map((x) => [x.s.서비스ID, x.r.score]));
  }
});

test("동시 첫 요청은 데이터 적재를 한 번만 한다", async () => {
  const s = await start();
  await Promise.all(Array.from({ length: 8 }, () => s.call("search_subsidy", { age: 30 })));
  assert.equal(fake.servicesSelect, 1);
});

test("카운터와 캐시 단위", () => {
  const c = new WindowCounter(1, perKstDay);
  const beforeMidnight = Date.UTC(2026, 0, 1, 14, 59, 59); // KST 23:59:59
  assert.ok(c.tryTake("", beforeMidnight));
  assert.ok(!c.tryTake("", beforeMidnight));
  assert.ok(c.tryTake("", beforeMidnight + 1000));
  const total = new WindowCounter(2, perKstDay), mine = new WindowCounter(1, perKstDay);
  assert.ok(takeAll([total], [mine], "a"));
  assert.ok(!takeAll([total], [mine], "a")); // 거절된 요청은 전체 몫을 쓰지 않는다
  assert.ok(takeAll([total], [mine], "b"));
  const k = new TtlCache(2);
  k.set("a", 1, 100, 0); k.set("b", 2, 100, 0);
  k.get("a", 1);
  k.set("c", 3, 100, 1);
  assert.equal(k.size, 2);
  assert.equal(k.get("b", 2), undefined);
  assert.equal(k.get("a", 2), 1);
  assert.equal(k.get("a", 200), undefined);
});
