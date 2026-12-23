// 시험 전용: 외부 API 주소를 로컬 가짜 서버로 돌리고, 그 밖의 외부 접속은 막는다.
const real = globalThis.fetch;
const fake = process.env.TEST_FAKE_ORIGIN;
globalThis.fetch = (input, init) => {
  const u = new URL(typeof input === "string" || input instanceof URL ? input : input.url);
  if (u.origin === "https://api.odcloud.kr") return real(fake + u.pathname + u.search, init);
  if (u.origin === fake) return real(input, init);
  throw new Error(`시험 중 외부 접속 차단: ${u.origin}`);
};
