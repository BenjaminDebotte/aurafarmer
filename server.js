import http from "node:http";
import { WebSocketServer } from "ws";
import { solveQuestion, listModels, THINKING_LEVELS } from "./solver.js";

const PORT = process.env.PORT || 8765;
const HOST = "127.0.0.1";
const ALLOWED_ORIGINS = new Set(["https://app.tryriot.com"]);

const sendJson = (res, status, data) => {
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(JSON.stringify(data));
};

async function readJson(req, maxBytes = 65536) {
  let body = "";
  for await (const chunk of req) {
    body += chunk;
    if (body.length > maxBytes) {
      throw new Error("Payload Too Large");
    }
  }
  return JSON.parse(body || "{}");
}

async function handleSolve(question, choices, options = {}) {
  try {
    const { model, thinking } = options;
    const result = await solveQuestion(question, choices, { model, thinking });
    return { status: "success", ...result };
  } catch (err) {
    return { status: "error", error: err.message };
  }
}

// 1. HTTP Server
const server = http.createServer(async (req, res) => {
  const origin = req.headers.origin;

  // Enforce origin validation for CORS
  if (origin && ALLOWED_ORIGINS.has(origin)) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  }

  if (req.method === "OPTIONS") {
    res.writeHead(204);
    res.end();
    return;
  }

  const url = new URL(req.url, `http://${req.headers.host || HOST}`);

  if (req.method === "GET" && (url.pathname === "/" || url.pathname === "/health")) {
    return sendJson(res, 200, { status: "ok", service: "aurafarmer", engine: "pi" });
  }

  if (req.method === "GET" && url.pathname === "/models") {
    return sendJson(res, 200, { status: "success", models: await listModels(), thinking_levels: THINKING_LEVELS });
  }

  if (req.method === "POST" && url.pathname === "/solve") {
    // Origin check for security
    if (origin && !ALLOWED_ORIGINS.has(origin)) {
      return sendJson(res, 403, { status: "error", error: "Forbidden origin" });
    }

    try {
      const { question, choices, model, thinking } = await readJson(req);
      const outcome = await handleSolve(question, choices, { model, thinking });
      return sendJson(res, outcome.status === "success" ? 200 : 400, outcome);
    } catch (err) {
      const statusCode = err.message === "Payload Too Large" ? 413 : 400;
      return sendJson(res, statusCode, { status: "error", error: err.message });
    }
  }

  sendJson(res, 404, { error: "Not Found" });
});

// 2. WebSocket Server with Origin Verification
const wss = new WebSocketServer({
  server,
  verifyClient: (info, done) => {
    const origin = info.origin || info.req.headers.origin;
    // Allow TryRiot and direct local debugging clients (like wscat or tests without origin header)
    if (!origin || ALLOWED_ORIGINS.has(origin) || origin.startsWith("http://127.0.0.1")) {
      return done(true);
    }
    console.warn(`\x1b[33m[Security] Rejected WebSocket connection from unauthorized origin: ${origin}\x1b[0m`);
    done(false, 403, "Forbidden");
  },
});

wss.on("connection", (ws, req) => {
  const origin = req.headers.origin || "local";
  console.log(`\x1b[32m[WebSocket] Client connected from: ${origin}\x1b[0m`);

  ws.send(JSON.stringify({
    type: "connected",
    message: "AuraFarmer Pi Solver Bridge active",
    timestamp: Date.now(),
  }));

  ws.on("message", async (data) => {
    try {
      const payload = JSON.parse(data.toString());

      if (payload.type === "ping") {
        return ws.send(JSON.stringify({ type: "pong", timestamp: Date.now() }));
      }

      if (payload.type === "models") {
        return ws.send(JSON.stringify({
          type: "models",
          models: await listModels(),
          thinking_levels: THINKING_LEVELS,
        }));
      }

      if (payload.type === "solve") {
        const { id, question, choices, model, thinking } = payload;
        console.log(`\n\x1b[36m[AuraFarmer] Solving ID [${id ? id.slice(0, 16) : "n/a"}...]\x1b[0m`);
        console.log(`  Q: ${question?.slice(0, 70)}...`);
        const outcome = await handleSolve(question, choices, { model, thinking });
        ws.send(JSON.stringify({ type: "answer", id, ...outcome }));
      }
    } catch (err) {
      console.error("\x1b[31m[WebSocket Error] Malformed message:\x1b[0m", err.message);
    }
  });

  ws.on("close", () => {
    console.log("[WebSocket] Client disconnected.");
  });
});

server.listen(PORT, HOST, () => {
  console.log("==================================================");
  console.log("         ⚡ AuraFarmer TryRiot Daemon ⚡         ");
  console.log("==================================================");
  console.log(`  Engine:     Pi CLI (--no-session --no-tools)`);
  console.log(`  Origin:     Restricted to https://app.tryriot.com`);
  console.log(`  HTTP API:   http://${HOST}:${PORT}/solve`);
  console.log(`  WebSocket:  ws://${HOST}:${PORT}`);
  console.log("==================================================");
});
