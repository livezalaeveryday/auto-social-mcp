import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";
import { WebSocketServer, WebSocket } from "ws";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { randomUUID, randomBytes, timingSafeEqual } from "node:crypto";

const SERVER_VERSION = "1.7.1";

const MEDIA_EXT = new Set([".mp4", ".mov", ".webm", ".m4v", ".avi", ".mkv", ".jpg", ".jpeg", ".png", ".gif", ".webp"]);

// ตรวจไฟล์แนบก่อนส่งให้ Extension (ส่งแค่ path ไม่ส่งตัวไฟล์ผ่าน WebSocket)
function resolveMediaPath(raw: string): string {
  const cleaned = raw.trim().replace(/^"|"$/g, "");
  if (!path.isAbsolute(cleaned)) throw new Error(`media_path ต้องเป็น absolute path: ${cleaned}`);
  const abs = path.resolve(cleaned);
  if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) throw new Error(`ไม่พบไฟล์: ${abs}`);
  const ext = path.extname(abs).toLowerCase();
  if (!MEDIA_EXT.has(ext)) throw new Error(`ไม่รองรับนามสกุลไฟล์ ${ext}`);
  return abs;
}

// --- 1. WebSocket Bridge สำหรับคุยกับ Chrome Extension ---
// ผูกเฉพาะ 127.0.0.1 เท่านั้น: ห้ามให้เครื่องอื่นใน LAN เชื่อมเข้ามาสั่งโพสต์ได้
const WS_PORT = 8765;
const wss = new WebSocketServer({ host: "127.0.0.1", port: WS_PORT });
let extensionSocket: WebSocket | null = null;

interface PendingJob {
  resolve: (value: any) => void;
  reject: (reason?: any) => void;
  timer: NodeJS.Timeout;
}
const pendingJobs = new Map<string, PendingJob>();

// --- Sequential Queue Manager (แทรก Random Delay 1-3 นาที ระหว่างโพสต์แบบ immediate) ---
interface QueueItem {
  id: string;
  platform: string;
  publish_type: "immediate" | "schedule";
  status: "queued" | "waiting_delay" | "running" | "done" | "error";
  payload: Record<string, any>;
  timeoutMs: number;
  resolve: (val: any) => void;
  reject: (err: any) => void;
}

const postQueue: QueueItem[] = [];
let queueRunning = false;
let lastImmediateFinishedAt = 0;
const MIN_IMMEDIATE_DELAY_MS = 60_000;  // 1 นาที
const MAX_IMMEDIATE_DELAY_MS = 180_000; // 3 นาที

const sleepMs = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function processQueue() {
  if (queueRunning) return;
  queueRunning = true;
  try {
    while (postQueue.length > 0) {
      const item = postQueue[0];
      if (item.publish_type === "immediate" && lastImmediateFinishedAt > 0) {
        const targetDelay =
          MIN_IMMEDIATE_DELAY_MS +
          Math.floor(Math.random() * (MAX_IMMEDIATE_DELAY_MS - MIN_IMMEDIATE_DELAY_MS + 1));
        const elapsed = Date.now() - lastImmediateFinishedAt;
        const waitMs = Math.max(0, targetDelay - elapsed);
        if (waitMs > 0) {
          item.status = "waiting_delay";
          console.error(`[Queue] Waiting ${Math.round(waitMs / 1000)}s before next immediate post (${item.platform})...`);
          await sleepMs(waitMs);
        }
      }

      item.status = "running";
      try {
        const result = await sendToExtension("execute_post", item.payload, item.timeoutMs);
        item.status = "done";
        if (item.publish_type === "immediate") lastImmediateFinishedAt = Date.now();
        item.resolve(result);
      } catch (err) {
        item.status = "error";
        item.reject(err);
      } finally {
        postQueue.shift();
      }
    }
  } finally {
    queueRunning = false;
  }
}

function enqueuePost(payload: Record<string, any>, timeoutMs: number): Promise<any> {
  return new Promise((resolve, reject) => {
    const id = `q_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    postQueue.push({
      id,
      platform: String(payload.platform || "x"),
      publish_type: payload.publish_type === "schedule" ? "schedule" : "immediate",
      status: "queued",
      payload,
      timeoutMs,
      resolve,
      reject,
    });
    processQueue();
  });
}

wss.on("connection", (ws) => {
  console.error("[WS] Chrome Extension connected!");
  extensionSocket = ws;

  ws.on("message", (raw) => {
    try {
      const msg = JSON.parse(raw.toString());
      if (msg.type === "job_result" && msg.jobId && pendingJobs.has(msg.jobId)) {
        const job = pendingJobs.get(msg.jobId)!;
        clearTimeout(job.timer);
        pendingJobs.delete(msg.jobId);
        job.resolve(msg.payload);
      }
    } catch (err) {
      console.error("[WS] Invalid message:", err);
    }
  });

  ws.on("close", () => {
    console.error("[WS] Chrome Extension disconnected.");
    if (extensionSocket === ws) extensionSocket = null;
    // งานที่รอผลอยู่ให้ fail ทันที ไม่ต้องรอ timeout เต็ม
    for (const [jobId, job] of pendingJobs) {
      clearTimeout(job.timer);
      job.reject(new Error("Chrome Extension ตัดการเชื่อมต่อระหว่างรอผล"));
      pendingJobs.delete(jobId);
    }
  });
});

function sendToExtension(action: string, payload: Record<string, any>, timeoutMs = 120000): Promise<any> {
  return new Promise((resolve, reject) => {
    if (!extensionSocket || extensionSocket.readyState !== WebSocket.OPEN) {
      return reject(new Error("Chrome Extension ยังไม่ได้เชื่อมต่อ (กรุณาเปิด Chrome และเช็ก Side Panel)"));
    }

    const jobId = `job_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const timer = setTimeout(() => {
      pendingJobs.delete(jobId);
      reject(new Error(`Timeout: Chrome Extension ไม่ตอบกลับภายใน ${Math.round(timeoutMs / 1000)} วินาที`));
    }, timeoutMs);

    pendingJobs.set(jobId, { resolve, reject, timer });
    extensionSocket.send(JSON.stringify({ jobId, action, payload }));
  });
}

// --- 2. MCP Server (ใช้ร่วมกันทุก Transport: stdio สำหรับ Agent Local, Streamable HTTP สำหรับ Agent แบบ Subscribe/Cloud) ---
function createMcpServer(): Server {
  const server = new Server(
    { name: "auto-social-mcp", version: SERVER_VERSION },
    { capabilities: { tools: {} } }
  );

  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: [
      {
        name: "check_extension_status",
        description: "ตรวจสอบว่า Chrome Extension เชื่อมต่อกับ MCP Server พร้อมใช้งานหรือไม่",
        inputSchema: { type: "object", properties: {} },
      },
      {
        name: "create_social_post",
        description: "ส่งคำสั่งให้ Chrome Extension เปิดเว็บโซเชียลและกรอกข้อความโพสต์ รองรับ X, Facebook, TikTok และ YouTube",
        inputSchema: {
          type: "object",
          properties: {
            platform: {
              type: "string",
              enum: ["x", "facebook", "tiktok", "youtube", "youtube_post"],
              description: "แพลตฟอร์มเป้าหมาย (x, facebook, tiktok, youtube = อัปโหลดวิดีโอ, youtube_post = โพสต์ชุมชน YouTube)",
            },
            title: {
              type: "string",
              description: "ชื่อคลิป (ใช้สำหรับ YouTube โดยเฉพาะ)",
            },
            content: {
              type: "string",
              description: "ข้อความแคปชันหรือคำอธิบายที่ปรับแต่งให้เหมาะกับแพลตฟอร์มนั้นแล้ว",
            },
            media_path: {
              type: "string",
              description: "(ไม่บังคับ) Absolute path ของไฟล์รูป/วิดีโอในเครื่องที่รัน MCP Server เช่น C:/Videos/clip.mp4 จะถูกแนบอัตโนมัติ (จำเป็นสำหรับ TikTok/YouTube)",
            },
            mode: {
              type: "string",
              enum: ["semi_auto", "full_auto"],
              default: "semi_auto",
              description: "semi_auto = กรอกรอไว้ให้คนกดโพสต์เอง, full_auto = กดโพสต์ทันที",
            },
            publish_type: {
              type: "string",
              enum: ["immediate", "schedule"],
              default: "immediate",
              description: "immediate = โพสต์ทันที (เข้าคิวพร้อม Random Delay 1-3 นาทีระหว่างโพสต์), schedule = ตั้งเวลาผ่าน Native Scheduler ของแพลตฟอร์ม",
            },
            schedule_time: {
              type: "string",
              description: "วันเวลาที่ต้องการตั้งเวลาโพสต์รูปแบบ ISO 8601 เช่น '2026-12-05T18:00:00+07:00' (จำเป็นเมื่อ publish_type = schedule)",
            },
            channel: {
              type: "string",
              description: "(เฉพาะ youtube/youtube_post) ชื่อช่องหรือ @handle ปลายทางใต้บัญชี Google ปัจจุบัน — ระบบจะสลับช่องให้ก่อนโพสต์ (ดูรายการจาก list_youtube_channels)",
            },
          },
          required: ["platform", "content"],
        },
      },
      {
        name: "list_youtube_channels",
        description: "รายชื่อช่อง YouTube ทั้งหมดใต้บัญชี Google ที่ล็อกอินอยู่ใน Chrome ตอนนี้ (อ่านจากเมนูสลับบัญชีของ YouTube) พร้อมช่องที่กำลังใช้งานอยู่",
        inputSchema: { type: "object", properties: {} },
      },
      {
        name: "switch_youtube_channel",
        description: "สลับช่อง YouTube ที่ใช้งานอยู่ ไปยังช่องที่ระบุ (ชื่อช่องหรือ @handle) ใต้บัญชี Google ปัจจุบัน",
        inputSchema: { type: "object", properties: { channel: { type: "string", description: "ชื่อช่องหรือ @handle ปลายทาง" } }, required: ["channel"] },
      },
      {
        name: "get_queue_status",
        description: "ตรวจสอบสถานะคิวโพสต์ที่กำลังรอหรือกำลังทำงานอยู่ใน Sequential Queue Manager",
        inputSchema: { type: "object", properties: {} },
      },
    ],
  }));

  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const { name, arguments: args } = request.params;

    if (name === "check_extension_status") {
      const connected = !!(extensionSocket && extensionSocket.readyState === WebSocket.OPEN);
      return {
        content: [
          {
            type: "text",
            text: connected
              ? "✅ Chrome Extension เชื่อมต่ออยู่และพร้อมรับคำสั่ง (รองรับ X, Facebook, TikTok, YouTube)"
              : "❌ ยังไม่ได้เชื่อมต่อกับ Chrome Extension (WebSocket port 8765)",
          },
        ],
      };
    }

    if (name === "list_youtube_channels" || name === "switch_youtube_channel") {
      try {
        const action = name === "list_youtube_channels" ? "list_channels" : "switch_channel";
        const result = await sendToExtension(action, { channel: args?.channel ? String(args.channel) : undefined }, 90000);
        return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
      } catch (error: any) {
        return { isError: true, content: [{ type: "text", text: `เกิดข้อผิดพลาด: ${error.message}` }] };
      }
    }


    if (name === "get_queue_status") {
      const summary = postQueue.map((q, idx) => ({
        position: idx + 1,
        id: q.id,
        platform: q.platform,
        publish_type: q.publish_type,
        status: q.status,
      }));
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify({ queue_length: summary.length, running: queueRunning, items: summary }, null, 2),
          },
        ],
      };
    }

    if (name === "create_social_post") {
      const platform = String(args?.platform || "x");
      const title = args?.title ? String(args.title) : undefined;
      const content = String(args?.content || "");
      const mode = args?.mode === "full_auto" ? "full_auto" : "semi_auto";
      const publish_type = args?.publish_type === "schedule" ? "schedule" : "immediate";
      const schedule_time = args?.schedule_time ? String(args.schedule_time) : undefined;

      if (publish_type === "schedule") {
        if (!schedule_time || Number.isNaN(new Date(schedule_time).getTime())) {
          return {
            isError: true,
            content: [{ type: "text", text: "กรุณาระบุ schedule_time รูปแบบ ISO 8601 ให้ถูกต้อง เช่น '2026-12-05T18:00:00+07:00'" }],
          };
        }
      }

      try {
        const media_path = args?.media_path ? resolveMediaPath(String(args.media_path)) : undefined;
        const timeoutMs = media_path ? 420000 : 120000;
        const channel = args?.channel ? String(args.channel) : undefined;
        const result = await enqueuePost(
          { platform, title, content, mode, media_path, publish_type, schedule_time, channel },
          timeoutMs
        );
        return {
          content: [{ type: "text", text: JSON.stringify(result, null, 2) }],
        };
      } catch (error: any) {
        return {
          isError: true,
          content: [{ type: "text", text: `เกิดข้อผิดพลาด: ${error.message}` }],
        };
      }
    }

    throw new Error(`Unknown tool: ${name}`);
  });

  return server;
}

// --- 3. Streamable HTTP Transport สำหรับ Agent แบบ Subscribe / Cloud ---
// Agent ประเภทนี้ (เช่น Muse, ChatGPT, Gemini แบบ Web) เรียก MCP ผ่าน URL + HTTPS เท่านั้น
// รันเซิร์ฟเวอร์นี้บนเครื่องผู้ใช้ แล้วเปิดทางเข้าด้วย Tunnel (Cloudflare Tunnel / Tailscale Funnel)
// ทุกคำขอต้องมี Authorization: Bearer <AUTO_SOCIAL_TOKEN> เสมอ
const HTTP_PORT = Number(process.env.AUTO_SOCIAL_HTTP_PORT || 8766);
const HTTP_HOST = process.env.AUTO_SOCIAL_HTTP_HOST || "127.0.0.1";

function tokenMatches(provided: string | undefined, expected: string): boolean {
  if (!provided) return false;
  const a = Buffer.from(provided);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

async function startHttpTransport(token: string) {
  const transports = new Map<string, StreamableHTTPServerTransport>();

  const httpServer = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);

      if (url.pathname === "/health") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ ok: true, name: "auto-social-mcp", version: SERVER_VERSION }));
        return;
      }

      if (url.pathname !== "/mcp") {
        res.writeHead(404, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "not_found" }));
        return;
      }

      const auth = req.headers.authorization || "";
      const bearer = auth.startsWith("Bearer ") ? auth.slice(7) : undefined;
      if (!tokenMatches(bearer, token)) {
        res.writeHead(401, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ jsonrpc: "2.0", error: { code: -32001, message: "Unauthorized" }, id: null }));
        return;
      }

      // อ่าน body สำหรับ POST
      let body: any = undefined;
      if (req.method === "POST") {
        const chunks: Buffer[] = [];
        for await (const chunk of req) chunks.push(chunk as Buffer);
        const raw = Buffer.concat(chunks).toString("utf8");
        body = raw ? JSON.parse(raw) : undefined;
      }

      const sessionId = req.headers["mcp-session-id"] as string | undefined;
      let transport: StreamableHTTPServerTransport | undefined;

      if (sessionId && transports.has(sessionId)) {
        transport = transports.get(sessionId)!;
      } else if (!sessionId && req.method === "POST" && body?.method === "initialize") {
        transport = new StreamableHTTPServerTransport({
          sessionIdGenerator: () => randomUUID(),
          onsessioninitialized: (sid) => {
            transports.set(sid, transport!);
          },
        });
        transport.onclose = () => {
          if (transport!.sessionId) transports.delete(transport!.sessionId);
        };
        const mcpServer = createMcpServer();
        await mcpServer.connect(transport);
      } else {
        res.writeHead(400, { "Content-Type": "application/json" });
        res.end(JSON.stringify({
          jsonrpc: "2.0",
          error: { code: -32000, message: "Bad Request: no valid session (send initialize first)" },
          id: null,
        }));
        return;
      }

      await transport.handleRequest(req, res, body);
    } catch (err) {
      console.error("[HTTP] Request error:", err);
      if (!res.headersSent) {
        res.writeHead(500, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ jsonrpc: "2.0", error: { code: -32603, message: "Internal error" }, id: null }));
      }
    }
  });

  await new Promise<void>((resolve) => httpServer.listen(HTTP_PORT, HTTP_HOST, resolve));
  console.error(`[HTTP] MCP Streamable HTTP listening on http://${HTTP_HOST}:${HTTP_PORT}/mcp (Bearer token required)`);
}

async function main() {
  const args = process.argv.slice(2);
  const httpOnly = args.includes("--http-only");
  const httpEnabled = httpOnly || args.includes("--http") || process.env.AUTO_SOCIAL_HTTP === "1";

  if (httpEnabled) {
    let token = process.env.AUTO_SOCIAL_TOKEN || "";
    if (!token) {
      token = randomBytes(32).toString("hex");
      console.error(`[HTTP] AUTO_SOCIAL_TOKEN ไม่ได้ตั้งค่า — สร้าง token ชั่วคราวสำหรับรอบนี้: ${token}`);
    }
    await startHttpTransport(token);
  }

  if (!httpOnly) {
    const transport = new StdioServerTransport();
    await createMcpServer().connect(transport);
    console.error(`[MCP] Auto-Social MCP Server v${SERVER_VERSION} running via stdio (WS on ws://127.0.0.1:${WS_PORT})`);
  } else {
    console.error(`[MCP] Auto-Social MCP Server v${SERVER_VERSION} running in HTTP-only mode (WS on ws://127.0.0.1:${WS_PORT})`);
  }
}

main().catch((err) => {
  console.error("[MCP] Fatal error:", err);
  process.exit(1);
});
