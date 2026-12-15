import http from "node:http";
import { access, copyFile, mkdir } from "node:fs/promises";
import path from "node:path";
import { deriveKey } from "./crypto-box.js";
import { createStore } from "./store.js";
import { createAsrStore } from "./asr-store.js";
import { createLlmStore } from "./llm-store.js";
import { createNicheStore } from "./niche-store.js";
import { createUserStore } from "./users.js";
import { createSessionStore } from "./sessions.js";
import { signAccessToken, verifyAccessToken } from "./jwt.js";
import { tryServeWebApp } from "./web-app.js";
import { runPickFromBody } from "./pick-http.js";
import { commitRevisedFavorite, reviseFavoriteFromParts } from "./favorite-revise.js";

const PORT = Number(process.env.PORT || 8787);
const SYNC_TOKEN = String(process.env.SYNC_TOKEN || "").trim();
const ENCRYPTION_KEY = String(process.env.ENCRYPTION_KEY || "").trim();
const JWT_SECRET = String(process.env.JWT_SECRET || ENCRYPTION_KEY || "").trim();
const DATA_DIR = String(process.env.DATA_DIR || "/data").trim() || "/data";
const DEFAULT_USERNAME = String(process.env.DEFAULT_USERNAME || "hmq").trim();
const DEFAULT_PASSWORD = String(process.env.DEFAULT_PASSWORD || "qwer.123");

function failBoot(msg) {
  console.error(`[sync-server] ${msg}`);
  process.exit(1);
}

if (!ENCRYPTION_KEY || ENCRYPTION_KEY.length < 16) {
  failBoot("请设置 ENCRYPTION_KEY（至少 16 字符）");
}
if (!JWT_SECRET || JWT_SECRET.length < 16) {
  failBoot("请设置 JWT_SECRET 或与 ENCRYPTION_KEY 相同且≥16 字符");
}

let key;
try {
  key = deriveKey(ENCRYPTION_KEY);
} catch (e) {
  failBoot(e.message || String(e));
}

const userStore = createUserStore({ dataDir: DATA_DIR });
const sessionStore = createSessionStore({ dataDir: DATA_DIR });

function storeForUser(userId) {
  return createStore({ dataDir: DATA_DIR, key, userId: String(userId) });
}

function asrForUser(userId) {
  return createAsrStore({ dataDir: DATA_DIR, key, userId: String(userId) });
}

function llmForUser(userId) {
  return createLlmStore({ dataDir: DATA_DIR, key, userId: String(userId) });
}

function nicheForUser(userId) {
  return createNicheStore({ dataDir: DATA_DIR, key, userId: String(userId) });
}

async function maybeMigrateLegacySnapshot(userId) {
  const legacy = path.join(DATA_DIR, "snapshot.json");
  const targetDir = path.join(DATA_DIR, "users", String(userId));
  const target = path.join(targetDir, "snapshot.json");
  try {
    await access(legacy);
    await access(target);
    return;
  } catch {
    /* continue */
  }
  try {
    await access(legacy);
  } catch {
    return;
  }
  await mkdir(targetDir, { recursive: true });
  await copyFile(legacy, target);
  console.log(`[sync-server] migrated legacy snapshot.json → users/${userId}/`);
}

await userStore.ensureSeedUser({ username: DEFAULT_USERNAME, password: DEFAULT_PASSWORD });
const seedUser = await userStore.authenticate(DEFAULT_USERNAME, DEFAULT_PASSWORD);
if (seedUser) await maybeMigrateLegacySnapshot(seedUser.id);

function sendJson(res, status, body) {
  const raw = JSON.stringify(body);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(raw),
    "Cache-Control": "no-store",
  });
  res.end(raw);
}

function readBody(req, limit = 8 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on("data", (c) => {
      size += c.length;
      if (size > limit) {
        reject(Object.assign(new Error("body too large"), { code: "TOO_LARGE" }));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

function unauthorized(res, error = "unauthorized") {
  sendJson(res, 401, { ok: false, error });
}

function parseBearer(req) {
  const h = String(req.headers.authorization || "");
  const m = h.match(/^Bearer\s+(.+)$/i);
  return m ? m[1].trim() : "";
}

async function resolveAuth(req) {
  const bearer = parseBearer(req);
  if (!bearer) return null;

  const jwt = verifyAccessToken(bearer, JWT_SECRET);
  if (jwt) {
    const user = await userStore.getById(jwt.userId);
    if (!user) return null;
    return { userId: user.id, username: user.username, via: "jwt" };
  }

  // 兼容旧版单一 SYNC_TOKEN（等同默认账号数据空间）
  if (SYNC_TOKEN && SYNC_TOKEN.length >= 16 && bearer === SYNC_TOKEN && seedUser) {
    return { userId: seedUser.id, username: seedUser.username, via: "legacy-token" };
  }
  return null;
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);
    const pathName = url.pathname.replace(/\/+$/, "") || "/";

    if (req.method === "GET" && (pathName === "/health" || pathName === "/")) {
      sendJson(res, 200, {
        ok: true,
        service: "short-video-clone-sync",
        app: "/app",
        ts: Date.now(),
      });
      return;
    }

    if (req.method === "GET" || req.method === "HEAD") {
      const served = await tryServeWebApp(req, res, url.pathname, url.search);
      if (served) return;
    }

    if (req.method === "POST" && pathName === "/v1/auth/login") {
      const buf = await readBody(req, 256 * 1024);
      let body;
      try {
        body = JSON.parse(buf.toString("utf8") || "{}");
      } catch {
        sendJson(res, 400, { ok: false, error: "invalid json" });
        return;
      }
      const username = String(body.username || "").trim();
      const password = String(body.password || "");
      if (!username || !password) {
        sendJson(res, 400, { ok: false, error: "username and password required" });
        return;
      }
      const user = await userStore.authenticate(username, password);
      if (!user) {
        sendJson(res, 401, { ok: false, error: "用户名或密码错误" });
        return;
      }
      const refresh_token = await sessionStore.issueRefresh(user.id);
      const { token: access_token, expiresAt } = signAccessToken({
        secret: JWT_SECRET,
        userId: user.id,
        username: user.username,
      });
      sendJson(res, 200, {
        ok: true,
        access_token,
        refresh_token,
        expires_at: expiresAt,
        user_id: user.id,
        user_name: user.username,
      });
      return;
    }

    if (req.method === "POST" && pathName === "/v1/auth/refresh") {
      const buf = await readBody(req, 256 * 1024);
      let body;
      try {
        body = JSON.parse(buf.toString("utf8") || "{}");
      } catch {
        sendJson(res, 400, { ok: false, error: "invalid json" });
        return;
      }
      const refreshToken = String(body.refresh_token || "").trim();
      if (!refreshToken) {
        sendJson(res, 400, { ok: false, error: "refresh_token required" });
        return;
      }
      const hit = await sessionStore.consumeRefresh(refreshToken);
      if (!hit) {
        sendJson(res, 401, { ok: false, error: "refresh token 无效或已过期" });
        return;
      }
      const user = await userStore.getById(hit.userId);
      if (!user) {
        sendJson(res, 401, { ok: false, error: "用户不存在" });
        return;
      }
      const nextRefresh = await sessionStore.issueRefresh(user.id);
      const { token: access_token, expiresAt } = signAccessToken({
        secret: JWT_SECRET,
        userId: user.id,
        username: user.username,
      });
      sendJson(res, 200, {
        ok: true,
        access_token,
        refresh_token: nextRefresh,
        expires_at: expiresAt,
        user_id: user.id,
        user_name: user.username,
      });
      return;
    }

    if (req.method === "POST" && pathName === "/v1/auth/logout") {
      const buf = await readBody(req, 256 * 1024);
      let body = {};
      try {
        body = JSON.parse(buf.toString("utf8") || "{}");
      } catch {
        body = {};
      }
      const refreshToken = String(body.refresh_token || "").trim();
      if (refreshToken) await sessionStore.revokeRefresh(refreshToken);
      sendJson(res, 200, { ok: true });
      return;
    }

    const auth = await resolveAuth(req);
    if (!auth) {
      unauthorized(res);
      return;
    }

    const store = storeForUser(auth.userId);
    const asrStore = asrForUser(auth.userId);
    const llmStore = llmForUser(auth.userId);
    const nicheStore = nicheForUser(auth.userId);

    if (req.method === "GET" && pathName === "/v1/me") {
      sendJson(res, 200, { ok: true, user_id: auth.userId, user_name: auth.username });
      return;
    }

    if (req.method === "GET" && pathName === "/v1/snapshot") {
      const snap = await store.getSnapshot();
      sendJson(res, 200, {
        ok: true,
        revision: snap.revision,
        updatedAt: snap.updatedAt,
        payload: snap.payload,
      });
      return;
    }

    if (req.method === "PUT" && pathName === "/v1/snapshot") {
      const buf = await readBody(req);
      let body;
      try {
        body = JSON.parse(buf.toString("utf8") || "{}");
      } catch {
        sendJson(res, 400, { ok: false, error: "invalid json" });
        return;
      }
      if (!body || typeof body.payload !== "object" || body.payload === null) {
        sendJson(res, 400, { ok: false, error: "payload required" });
        return;
      }
      try {
        const snap = await store.putSnapshot({
          expectedRevision: body.revision,
          payload: body.payload,
        });
        sendJson(res, 200, {
          ok: true,
          revision: snap.revision,
          updatedAt: snap.updatedAt,
        });
      } catch (e) {
        if (e?.code === "CONFLICT") {
          sendJson(res, 409, {
            ok: false,
            error: "revision conflict",
            revision: e.currentRevision,
          });
          return;
        }
        throw e;
      }
      return;
    }

    if (req.method === "GET" && pathName === "/v1/asr") {
      const cacheKey = String(url.searchParams.get("key") || "").trim();
      if (!cacheKey) {
        sendJson(res, 400, { ok: false, error: "key required" });
        return;
      }
      const entry = await asrStore.get(cacheKey);
      sendJson(res, 200, { ok: true, entry });
      return;
    }

    if (req.method === "PUT" && pathName === "/v1/asr") {
      const buf = await readBody(req);
      let body;
      try {
        body = JSON.parse(buf.toString("utf8") || "{}");
      } catch {
        sendJson(res, 400, { ok: false, error: "invalid json" });
        return;
      }
      try {
        const entry = await asrStore.put(body?.key, {
          text: body?.text,
          mediaUrl: body?.mediaUrl,
          at: body?.at,
        });
        sendJson(res, 200, { ok: true, entry });
      } catch (e) {
        if (e?.code === "BAD_REQUEST") {
          sendJson(res, 400, { ok: false, error: e.message });
          return;
        }
        throw e;
      }
      return;
    }

    if (req.method === "GET" && pathName === "/v1/llm") {
      const cacheKey = String(url.searchParams.get("key") || "").trim();
      if (!cacheKey) {
        sendJson(res, 400, { ok: false, error: "key required" });
        return;
      }
      const entry = await llmStore.get(cacheKey);
      sendJson(res, 200, { ok: true, entry });
      return;
    }

    if (req.method === "PUT" && pathName === "/v1/llm") {
      const buf = await readBody(req);
      let body;
      try {
        body = JSON.parse(buf.toString("utf8") || "{}");
      } catch {
        sendJson(res, 400, { ok: false, error: "invalid json" });
        return;
      }
      try {
        const entry = await llmStore.put(body?.key, {
          text: body?.text,
          at: body?.at,
        });
        sendJson(res, 200, { ok: true, entry });
      } catch (e) {
        if (e?.code === "BAD_REQUEST") {
          sendJson(res, 400, { ok: false, error: e.message });
          return;
        }
        throw e;
      }
      return;
    }

    if (req.method === "GET" && pathName === "/v1/niche-research") {
      const niche = String(url.searchParams.get("niche") || "").trim();
      if (!niche) {
        sendJson(res, 400, { ok: false, error: "niche required" });
        return;
      }
      const brief = await nicheStore.get(niche);
      sendJson(res, 200, { ok: true, brief });
      return;
    }

    if (req.method === "PUT" && pathName === "/v1/niche-research") {
      const buf = await readBody(req);
      let body;
      try {
        body = JSON.parse(buf.toString("utf8") || "{}");
      } catch {
        sendJson(res, 400, { ok: false, error: "invalid json" });
        return;
      }
      try {
        const brief = await nicheStore.put(body?.niche, body?.brief);
        sendJson(res, 200, { ok: true, brief });
      } catch (e) {
        if (e?.code === "BAD_REQUEST") {
          sendJson(res, 400, { ok: false, error: e.message });
          return;
        }
        throw e;
      }
      return;
    }

    if (req.method === "POST" && pathName === "/v1/favorites/revise") {
      const buf = await readBody(req);
      let body;
      try {
        body = JSON.parse(buf.toString("utf8") || "{}");
      } catch {
        sendJson(res, 400, { ok: false, error: "invalid json" });
        return;
      }
      const snap = await store.getSnapshot();
      const list = Array.isArray(snap.payload?.favoriteScripts) ? snap.payload.favoriteScripts : [];
      const id = String(body?.id || "").trim();
      const item = list.find((row) => row && row.id === id);
      if (!item) {
        sendJson(res, 404, { ok: false, error: "找不到这条收藏" });
        return;
      }
      try {
        const out = await reviseFavoriteFromParts({
          item,
          settings: snap.payload?.settings || {},
          nicheResearch: snap.payload?.nicheResearch || {},
          note: body?.note,
        });
        if (!out.json.ok || out.json.unchanged) {
          sendJson(res, out.status, {
            ...out.json,
            item,
            revision: snap.revision,
            updatedAt: snap.updatedAt,
          });
          return;
        }
        const saved = await commitRevisedFavorite(store, item.id, out.json.script);
        if (saved.status !== 200) {
          sendJson(res, saved.status, saved.json);
          return;
        }
        sendJson(res, 200, {
          ok: true,
          unchanged: false,
          message: out.json.message,
          item: saved.item,
          revision: saved.revision,
          updatedAt: saved.updatedAt,
        });
      } catch (error) {
        if (error?.code === "CONFLICT") {
          sendJson(res, 409, { ok: false, error: "云端刚更新过，请刷新后再改" });
          return;
        }
        sendJson(res, 502, { ok: false, error: String(error?.message || error) });
      }
      return;
    }

    if (req.method === "POST" && pathName === "/v1/pick") {
      const buf = await readBody(req, 18 * 1024 * 1024);
      let body;
      try {
        body = JSON.parse(buf.toString("utf8") || "{}");
      } catch {
        sendJson(res, 400, { ok: false, error: "invalid json" });
        return;
      }
      const snap = await store.getSnapshot();
      try {
        const out = await runPickFromBody({
          body,
          settings: snap.payload?.settings || {},
          today: new Date().toISOString().slice(0, 10),
        });
        sendJson(res, out.status, out.json);
      } catch (error) {
        sendJson(res, 502, { ok: false, error: String(error?.message || error) });
      }
      return;
    }

    sendJson(res, 404, { ok: false, error: "not found" });
  } catch (e) {
    if (e?.code === "TOO_LARGE") {
      sendJson(res, 413, { ok: false, error: "body too large" });
      return;
    }
    console.error(e);
    sendJson(res, 500, { ok: false, error: "internal error" });
  }
});

server.listen(PORT, "0.0.0.0", () => {
  console.log(`[sync-server] listening on :${PORT} data=${DATA_DIR} auth=user-login web=/app`);
});