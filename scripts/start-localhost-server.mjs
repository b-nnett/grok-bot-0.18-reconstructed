#!/usr/bin/env node
/**
 * Grok Bot Localhost Server
 *
 * Runs the coordinator, host, and inference router as a headless HTTP server.
 * Serves the React frontend and exposes APIs over localhost:8080.
 *
 * Usage:
 *   npm run localhost:server
 *   # or
 *   node scripts/start-localhost-server.mjs
 */

import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { readFile } from "node:fs/promises";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..");
const PORT = process.env.PORT || 8080;
const HOST = process.env.HOST || "127.0.0.1";

/**
 * Mock host coordinator services (stub for now)
 * In production, these would be imported from the actual host/coordinator
 */
const createCoordinatorService = () => {
  const state = {
    providers: ["cursor", "claude", "codex", "openrouter"],
    selectedProvider: "cursor",
    isLocalDockerEnabled: false,
    conversations: [],
  };

  return {
    getState: async () => state,
    setProvider: async (provider) => {
      if (state.providers.includes(provider)) {
        state.selectedProvider = provider;
        return { ok: true, provider };
      }
      return { ok: false, error: "Unknown provider" };
    },
    createConversation: async (title) => {
      const id = `conv-${Date.now()}`;
      state.conversations.push({ id, title, createdAt: new Date(), messages: [] });
      return { ok: true, conversationId: id };
    },
    sendMessage: async (conversationId, message) => {
      const conv = state.conversations.find((c) => c.id === conversationId);
      if (!conv) return { ok: false, error: "Conversation not found" };
      conv.messages.push({
        id: `msg-${Date.now()}`,
        role: "user",
        content: message,
        timestamp: new Date(),
      });
      // Mock inference response
      return {
        ok: true,
        response: {
          role: "assistant",
          content: `[${state.selectedProvider}] Received: ${message}`,
        },
      };
    },
  };
};

const coordinator = createCoordinatorService();

/**
 * Serve static frontend assets
 */
const serveFrontendAsset = async (assetPath) => {
  try {
    const fullPath = path.join(repoRoot, "frontend", "dist", assetPath);
    // Prevent directory traversal
    if (!fullPath.startsWith(path.join(repoRoot, "frontend", "dist"))) {
      return null;
    }
    return await readFile(fullPath);
  } catch {
    return null;
  }
};

/**
 * Parse JSON body from request
 */
const parseRequestBody = async (req) => {
  return new Promise((resolve, reject) => {
    let data = "";
    req.on("data", (chunk) => {
      data += chunk;
      if (data.length > 1e6) reject(new Error("Payload too large"));
    });
    req.on("end", () => {
      try {
        resolve(data ? JSON.parse(data) : {});
      } catch (e) {
        reject(e);
      }
    });
  });
};

/**
 * HTTP Request Router
 */
const handleRequest = async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  const pathname = url.pathname;
  const method = req.method;

  // Enable CORS for development
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");

  if (method === "OPTIONS") {
    res.writeHead(204);
    res.end();
    return;
  }

  // API Routes
  try {
    // GET /api/health
    if (method === "GET" && pathname === "/api/health") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          status: "ok",
          version: "0.18.0-localhost",
          timestamp: new Date().toISOString(),
        })
      );
      return;
    }

    // GET /api/coordinator/state
    if (method === "GET" && pathname === "/api/coordinator/state") {
      const state = await coordinator.getState();
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ ok: true, data: state }));
      return;
    }

    // POST /api/coordinator/provider
    if (method === "POST" && pathname === "/api/coordinator/provider") {
      const body = await parseRequestBody(req);
      const result = await coordinator.setProvider(body.provider);
      res.writeHead(result.ok ? 200 : 400, { "Content-Type": "application/json" });
      res.end(JSON.stringify(result));
      return;
    }

    // POST /api/coordinator/conversation
    if (method === "POST" && pathname === "/api/coordinator/conversation") {
      const body = await parseRequestBody(req);
      const result = await coordinator.createConversation(body.title || "New Conversation");
      res.writeHead(result.ok ? 201 : 400, { "Content-Type": "application/json" });
      res.end(JSON.stringify(result));
      return;
    }

    // POST /api/coordinator/message
    if (method === "POST" && pathname === "/api/coordinator/message") {
      const body = await parseRequestBody(req);
      const result = await coordinator.sendMessage(body.conversationId, body.message);
      res.writeHead(result.ok ? 200 : 400, { "Content-Type": "application/json" });
      res.end(JSON.stringify(result));
      return;
    }

    // Serve frontend - redirect root to index.html
    if (pathname === "/") {
      const html = await serveFrontendAsset("index.html");
      if (html) {
        res.writeHead(200, { "Content-Type": "text/html" });
        res.end(html);
        return;
      }
    }

    // Serve static assets (JS, CSS, etc)
    if (pathname.match(/\.(js|css|woff2|svg|png|jpg)$/)) {
      const asset = await serveFrontendAsset(pathname);
      if (asset) {
        const contentTypes = {
          ".js": "application/javascript",
          ".css": "text/css",
          ".woff2": "font/woff2",
          ".svg": "image/svg+xml",
          ".png": "image/png",
          ".jpg": "image/jpeg",
        };
        const ext = path.extname(pathname);
        res.writeHead(200, { "Content-Type": contentTypes[ext] || "application/octet-stream" });
        res.end(asset);
        return;
      }
    }

    // 404
    res.writeHead(404, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ error: "Not found", path: pathname }));
  } catch (error) {
    console.error(`[Error] ${method} ${pathname}:`, error.message);
    res.writeHead(500, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ error: error.message }));
  }
};

// Create and start server
const server = http.createServer(handleRequest);

server.listen(PORT, HOST, () => {
  console.log(`
╔══════════════════════════════════════════════════════════════╗
║          🤖 Grok Bot 0.18 — Localhost Server               ║
╚══════════════════════════════════════════════════════════════╝

📍 Server running at:
   http://${HOST}:${PORT}

🔗 Endpoints:
   GET  /                           Frontend UI
   GET  /api/health                 Health check
   GET  /api/coordinator/state      Get coordinator state
   POST /api/coordinator/provider   Set inference provider
   POST /api/coordinator/conversation  Create new conversation
   POST /api/coordinator/message    Send message to AI

✅ Ready to accept requests!
⏹️  Press Ctrl+C to stop

Environment:
   NODE_ENV: ${process.env.NODE_ENV || "development"}
   PORT: ${PORT}
   HOST: ${HOST}
  `);
});

server.on("error", (error) => {
  if (error.code === "EADDRINUSE") {
    console.error(`❌ Port ${PORT} is already in use.`);
    console.error(`Try: PORT=8081 npm run localhost:server`);
  } else {
    console.error("❌ Server error:", error);
  }
  process.exit(1);
});

process.on("SIGINT", () => {
  console.log("\n👋 Shutting down...");
  server.close(() => {
    console.log("Server stopped.");
    process.exit(0);
  });
});
