/**
 * 真实 MCP client：通过 stdio 连上 canvas-mvp server，列出工具并调用。
 * 用法：node mcp-call.mjs <toolName> [json-args]
 * 不带参数时只列工具。
 */
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SERVER = path.join(HERE, "server.mjs");
const ROOT = process.env.XH_ROOT || path.join(HERE, "..", "test-vault");

const transport = new StdioClientTransport({
  command: process.execPath,
  args: [SERVER, "--root", ROOT],
  stderr: "inherit",
  env: { ...process.env },
});

const client = new Client({ name: "xh-live-probe", version: "1.0.0" });
await client.connect(transport);

const toolName = process.argv[2];
const rawArgs = process.argv[3];

if (!toolName) {
  const { tools } = await client.listTools();
  console.log("ROOT:", ROOT);
  console.log("TOOLS:", tools.length);
  for (const t of tools) {
    const keys = Object.keys(t.inputSchema?.properties || {});
    console.log(`- ${t.name} | ${t.title || ""} | ${keys.join(",")}`);
  }
} else {
  const args = rawArgs ? JSON.parse(rawArgs) : {};
  const res = await client.callTool({ name: toolName, arguments: args });
  const text = (res.content || [])
    .map((c) => (c.type === "text" ? c.text : `[${c.type}]`))
    .join("\n");
  console.log(text || JSON.stringify(res.structuredContent, null, 2));
}

await client.close();
