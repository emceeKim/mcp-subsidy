// stdio 엔트리포인트 (로컬/Claude Desktop stdio 연결용)
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { buildServer } from "./mcp.js";

const server = buildServer();
const transport = new StdioServerTransport();
await server.connect(transport);
