// HTTP 엔트리포인트 (Fly.io 배포용) — StreamableHTTP 무상태 모드 + /healthz
import express, { type NextFunction, type Request, type Response } from "express";
import { ipKeyGenerator, MemoryStore, rateLimit } from "express-rate-limit";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { buildServer } from "./mcp.js";
import { BODY_LIMIT, LIMITS, MAX_BATCH, MAX_RAW_TRAITS } from "./limits.js";

const app = express();
app.disable("x-powered-by");

app.get("/healthz", (_req, res) => {
  res.json({ status: "ok", service: "subsidy-mcp", ts: Date.now() });
});

const rpcError = (res: Response, status: number, code: number, message: string) =>
  res.status(status).json({ jsonrpc: "2.0", error: { code, message }, id: null });

// Fly 안에서는 프록시가 넣어 주는 Fly-Client-IP를 쓰고, 그 밖에서는 소켓 주소를 쓴다.
const onFly = !!process.env.FLY_APP_NAME;
function clientKey(req: Request): string {
  const ip = (onFly && req.get("fly-client-ip")) || req.socket.remoteAddress || "unknown";
  return ipKeyGenerator(ip); // IPv6는 대역 단위로 묶는다
}

const tooMany = (res: Response) =>
  rpcError(res, 429, -32029, `Rate limit exceeded — ${LIMITS.requestsPerMinute} req/min/IP. Please retry shortly.`);

const store = new MemoryStore();
const limiter = rateLimit({
  windowMs: 60_000,
  limit: LIMITS.requestsPerMinute,
  standardHeaders: true,
  legacyHeaders: false,
  store,
  keyGenerator: clientKey,
  handler: (_req, res) => { tooMany(res); },
});

// 형식 검사에 넘기기 전에 지나치게 긴 배열을 거른다.
type RawCall = { params?: { arguments?: { traits?: unknown } } } | null;
const hasHugeArray = (m: RawCall) => {
  const t = m?.params?.arguments?.traits;
  return Array.isArray(t) && t.length > MAX_RAW_TRAITS;
};

// 한 요청에 여러 메시지를 묶어 보내면 메시지 수만큼 센다.
async function checkMessages(req: Request, res: Response, next: NextFunction): Promise<void> {
  if ((Array.isArray(req.body) ? req.body.slice(0, MAX_BATCH) : [req.body]).some(hasHugeArray)) {
    rpcError(res, 400, -32602, "Too many items in traits.");
    return;
  }
  if (!Array.isArray(req.body)) return next();
  if (req.body.length > MAX_BATCH) {
    rpcError(res, 400, -32600, `Too many messages in one request (max ${MAX_BATCH}).`);
    return;
  }
  const key = clientKey(req);
  for (let i = 1; i < req.body.length; i++) {
    if ((await store.increment(key)).totalHits > LIMITS.requestsPerMinute) { tooMany(res); return; }
  }
  next();
}

// 무상태: 요청마다 server+transport 생성 (Fly auto-stop 친화). 세션을 보관하지 않는다.
// 횟수 제한을 본문 해석보다 먼저 적용한다.
app.post("/mcp", limiter, express.json({ limit: BODY_LIMIT }), checkMessages, async (req, res) => {
  const server = buildServer(clientKey(req));
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
  res.on("close", () => { void transport.close(); void server.close(); });
  try {
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  } catch (e) {
    console.error("[mcp] error:", (e as Error).message);
    if (!res.headersSent) res.status(500).json({ error: "internal" });
  }
});

// 본문이 너무 크거나 JSON이 아닐 때 등
app.use((err: { status?: number }, _req: Request, res: Response, next: NextFunction) => {
  if (res.headersSent) return next(err);
  const status = err.status && err.status >= 400 && err.status < 500 ? err.status : 500;
  if (status === 413) rpcError(res, 413, -32600, `Request body too large (max ${BODY_LIMIT}).`);
  else if (status < 500) rpcError(res, status, -32700, "Invalid request body.");
  else rpcError(res, 500, -32603, "Internal error.");
});

const port = Number(process.env.PORT ?? 8080);
const onListen = () => console.error(`[subsidy-mcp] HTTP listening on :${port}`);
const http = process.env.HOST ? app.listen(port, process.env.HOST, onListen) : app.listen(port, onListen);
http.headersTimeout = 15_000;
http.requestTimeout = 30_000; // 요청을 다 받을 때까지의 시간 (응답 시간과 무관)
