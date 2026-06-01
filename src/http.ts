// HTTP 엔트리포인트 (Fly.io 배포용) — StreamableHTTP 무상태 모드 + /healthz
import express from "express";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { buildServer } from "./mcp.js";

const app = express();
app.use(express.json({ limit: "4mb" }));

app.get("/healthz", (_req, res) => {
  res.json({ status: "ok", service: "subsidy-mcp", ts: Date.now() });
});

// 무상태: 요청마다 server+transport 생성 (Fly auto-stop 친화)
app.post("/mcp", async (req, res) => {
  const server = buildServer();
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
  res.on("close", () => { transport.close(); server.close(); });
  try {
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  } catch (e) {
    console.error("[mcp] error:", (e as Error).message);
    if (!res.headersSent) res.status(500).json({ error: "internal" });
  }
});

const port = Number(process.env.PORT ?? 8080);
app.listen(port, () => console.error(`[subsidy-mcp] HTTP listening on :${port}`));
