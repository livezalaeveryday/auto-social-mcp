// Test client: จำลอง Agent แบบ Subscribe/Cloud ที่เรียก MCP ผ่าน Streamable HTTP
// ใช้: AUTO_SOCIAL_TOKEN=<token> node test/remote-client.mjs [url]
// ค่าเริ่มต้น url = http://127.0.0.1:8766/mcp
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const url = new URL(process.argv[2] || "http://127.0.0.1:8766/mcp");
const token = process.env.AUTO_SOCIAL_TOKEN || "";

async function tryUnauthenticated() {
  const transport = new StreamableHTTPClientTransport(url);
  const client = new Client({ name: "unauth-probe", version: "0.0.1" }, { capabilities: {} });
  try {
    await client.connect(transport);
    console.error("FAIL: เชื่อมต่อโดยไม่มี token สำเร็จ (ต้องถูกปฏิเสธ)");
    process.exitCode = 1;
  } catch {
    console.error("PASS: ไม่มี token = เชื่อมต่อไม่ได้ตามคาด");
  }
}

async function main() {
  if (!token) {
    console.error("FAIL: ต้องตั้ง AUTO_SOCIAL_TOKEN ให้ตรงกับเซิร์ฟเวอร์");
    process.exit(1);
  }

  await tryUnauthenticated();

  const transport = new StreamableHTTPClientTransport(url, {
    requestInit: { headers: { Authorization: `Bearer ${token}` } },
  });
  const client = new Client({ name: "subscribe-agent-sim", version: "1.0.0" }, { capabilities: {} });
  await client.connect(transport);
  console.error("PASS: initialize + session สำเร็จ (มี token)");

  const tools = await client.listTools();
  const names = tools.tools.map((t) => t.name).sort();
  console.error("TOOLS:", names.join(", "));
  const expected = ["check_extension_status", "create_social_post", "get_queue_status"];
  if (JSON.stringify(names) !== JSON.stringify(expected)) {
    console.error("FAIL: รายชื่อ tools ไม่ตรงที่คาด");
    process.exitCode = 1;
  } else {
    console.error("PASS: tools ครบ 3 ตัว");
  }

  const status = await client.callTool({ name: "check_extension_status", arguments: {} });
  console.error("check_extension_status:", status.content?.[0]?.text);

  const queue = await client.callTool({ name: "get_queue_status", arguments: {} });
  console.error("get_queue_status:", queue.content?.[0]?.text);

  await client.close();
  console.error("DONE");
}

main().catch((err) => {
  console.error("FAIL:", err?.message || err);
  process.exit(1);
});
