import { createServer, IncomingMessage, ServerResponse } from "node:http";
import { isIP } from "node:net";
import type { Sponsor } from "./core";

export const isRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);

async function body(req: IncomingMessage): Promise<unknown> {
  if (req.headers["content-type"]?.split(";", 1)[0].trim().toLowerCase() !== "application/json") return;
  const chunks: Buffer[] = [];
  let bytes = 0;
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    bytes += chunk.length;
    if (bytes > 1024) return;
    chunks.push(chunk);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString("utf8")); } catch { return; }
}

function json(res: ServerResponse, status: number, data: unknown) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
  res.end(JSON.stringify(data));
}

function remoteIP(req: IncomingMessage, trustProxy: boolean) {
  const peer = req.socket.remoteAddress ?? "unknown";
  if (!trustProxy || !["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(peer)) return peer;
  const forwarded = req.headers["x-forwarded-for"];
  return typeof forwarded === "string" && isIP(forwarded) ? forwarded : peer;
}

export function createSponsorServer(sponsor: Sponsor, origin: string | undefined, trustProxy: boolean) {
  async function handle(req: IncomingMessage, res: ServerResponse) {
    if (origin) {
      res.setHeader("Access-Control-Allow-Origin", origin);
      res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
      res.setHeader("Access-Control-Allow-Headers", "Content-Type");
    }
    if (req.url === "/health" && req.method === "GET") {
      const health = await sponsor.health();
      return json(res, health.ok ? 200 : 503, health);
    }
    if (req.url === "/fund" && req.method === "OPTIONS") {
      res.writeHead(204).end();
      return;
    }
    if (req.url !== "/fund" || req.method !== "POST") {
      return json(res, 404, { status: "denied", reason: "not-found" });
    }
    const payload = await body(req);
    if (!isRecord(payload) || typeof payload.address !== "string" ||
      (payload.invite !== undefined && typeof payload.invite !== "string")) {
      res.setHeader("Connection", "close");
      return json(res, 400, { status: "denied", reason: "invalid-request" });
    }
    const result = await sponsor.fund(payload.address, payload.invite ?? "", remoteIP(req, trustProxy));
    return json(res, result.status === "denied" && result.reason === "rate-limit" ? 429 : 200, result);
  }
  const server = createServer({ headersTimeout: 5_000, requestTimeout: 10_000, connectionsCheckingInterval: 1_000 }, (req, res) => {
    void handle(req, res).catch(() => {
      if (!res.headersSent) json(res, 503, { status: "denied", reason: "unavailable" });
    });
  });
  server.maxConnections = 128;
  return server;
}
