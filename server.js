import http from "node:http";
import { WebSocketServer } from "ws";
import { solveQuestion } from "./solver.js";

const PORT = process.env.PORT || 8765;
const HOST = "127.0.0.1";

// 1. Create HTTP Server (supports both REST /solve and WebSocket upgrade)
const server = http.createServer(async (req, res) => {
  // CORS Headers
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");

  if (req.method === "OPTIONS") {
    res.writeHead(204);
    res.end();
    return;
  }

  const url = new URL(req.url, `http://${req.headers.host || HOST}`);

  // Health check
  if (req.method === "GET" && (url.pathname === "/" || url.pathname === "/health")) {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ status: "ok", service: "f-albert", engine: "pi" }));
    return;
  }

  // REST solve endpoint
  if (req.method === "POST" && url.pathname === "/solve") {
    let body = "";
    req.on("data", chunk => { body += chunk; });
    req.on("end", async () => {
      try {
        const { question, choices } = JSON.parse(body);
        const result = await solveQuestion(question, choices);
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ status: "success", ...result }));
      } catch (err) {
        res.writeHead(400, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ status: "error", error: err.message }));
      }
    });
    return;
  }

  res.writeHead(404, { "Content-Type": "application/json" });
  res.end(JSON.stringify({ error: "Not Found" }));
});

// 2. Attach WebSocket Server
const wss = new WebSocketServer({ server });

wss.on("connection", (ws, req) => {
  const origin = req.headers.origin || "unknown";
  console.log(`\n%c[WebSocket] Client connected from: ${origin}`, "color: green");

  // Send ready handshake
  ws.send(JSON.stringify({
    type: "connected",
    message: "f-albert Pi Solver Bridge active",
    timestamp: Date.now()
  }));

  ws.on("message", async (data) => {
    try {
      const payload = JSON.parse(data.toString());
      
      if (payload.type === "ping") {
        ws.send(JSON.stringify({ type: "pong", timestamp: Date.now() }));
        return;
      }

      if (payload.type === "solve") {
        const { id, question, choices } = payload;
        console.log(`\n[f-albert] Received question ID [${id || "n/a"}]:`);
        console.log(`  Q: ${question}`);
        console.log(`  Choices (${choices?.length}):`);
        choices?.forEach((c, i) => console.log(`    [${i}] ${c}`));

        try {
          const result = await solveQuestion(question, choices);
          ws.send(JSON.stringify({
            type: "answer",
            id,
            status: "success",
            ...result
          }));
        } catch (solveErr) {
          ws.send(JSON.stringify({
            type: "answer",
            id,
            status: "error",
            error: solveErr.message
          }));
        }
      }
    } catch (parseErr) {
      console.error("[WebSocket Error] Malformed message:", parseErr.message);
    }
  });

  ws.on("close", () => {
    console.log("[WebSocket] Client disconnected.");
  });
});

server.listen(PORT, HOST, () => {
  console.log("==================================================");
  console.log("           ⚡ f-albert TryRiot Daemon ⚡           ");
  console.log("==================================================");
  console.log(`  Engine:     Pi CLI (--no-session --no-tools)`);
  console.log(`  HTTP API:   http://${HOST}:${PORT}/solve`);
  console.log(`  WebSocket:  ws://${HOST}:${PORT}`);
  console.log(`  Status:     Listening for TryRiot browser events...`);
  console.log("==================================================");
});
