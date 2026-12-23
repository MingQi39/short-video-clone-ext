import http from "node:http";
import { deriveKey } from "./crypto-box.js";
import { createPool, ensureSchema, setSharedPool } from "./db.js";
import { migrateFromFiles } from "./migrate-from-files.js";
import { createStore } from "./store.js";
import { createLlmStore } from "./llm-store.js";
import { createAsrStore } from "./asr-store.js";
import { createUserStore } from "./users.js";
import { createSessionStore } from "./sessions.js";
import { signAccessToken, verifyAccessToken } from "./jwt.js";
import { tryServeWebApp } from "./web-app.js";
import { runPickFromBody } from "./pick-http.js";
import { runCaptionMetaFromBody } from "./caption-meta-http.js";
import { runDeskFromBody } from "./desk-http.js";
import { runScriptAnalysis } from "./script-http.js";
import { refreshVoiceStyle, runVoiceStyle } from "./exemplar-http.js";
import { runPostReview, runPostCompare } from "./post-review-http.js";
import { runAsrFromBody } from "./asr-http.js";
import { cardsFromKnowledgeFiles, deleteUserKnowledgeFile, loadUserKnowledgeCards, loadUserKnowledgeFiles, withLearnedNotes } from "./knowledge-files.js";
import {
  DEFAULT_LIBRARY_USERNAME,
  mergeExemplars,
  mergeExperiences,
  mergeLibraryCards,
  ownKnowledgeFiles,
} from "./default-library.js";
import { access } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

async function loadShared(name) {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [path.resolve(here, "../../shared", name), path.resolve(here, "../shared", name)];
  for (const file of candidates) {
    try {
      await access(file);
      return import(pathToFileURL(file).href);
    } catch {
      /* 本地仓库在上两级，Docker 镜像在上一级 */
    }
  }
  throw new Error("找不到 shared/" + name);
}

const { mergeDeskPlansByProduct } = await loadShared("desk-plan.js");

const PORT = Number(process.env.PORT || 8787);
const SYNC_TOKEN = String(process.env.SYNC_TOKEN || "").trim();
const ENCRYPTION_KEY = String(process.env.ENCRYPTION_KEY || "").trim();
const JWT_SECRET = String(process.env.JWT_SECRET || ENCRYPTION_KEY || "").trim();
const DATA_DIR = String(process.env.DATA_DIR || "/data").trim() || "/data";
const DATABASE_URL = String(process.env.DATABASE_URL || "").trim();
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
if (!DATABASE_URL) {
  failBoot("请设置 DATABASE_URL（PostgreSQL 连接串）");
}

let key;
try {
  key = deriveKey(ENCRYPTION_KEY);
} catch (e) {
  failBoot(e.message || String(e));
}

const pool = createPool(DATABASE_URL);
setSharedPool(pool);
await ensureSchema(pool);
try {
  const migration = await migrateFromFiles(pool, { dataDir: DATA_DIR });
  console.log("[sync-server] file→db migration", JSON.stringify(migration));
} catch (e) {
  console.error("[sync-server] file→db migration failed", e);
  failBoot(e.message || String(e));
}

const userStore = createUserStore({ pool });
const sessionStore = createSessionStore({ pool });

function storeForUser(userId) {
  return createStore({ pool, key, userId });
}

function llmForUser(userId) {
  return createLlmStore({ pool, key, userId });
}

function asrForUser(userId) {
  return createAsrStore({ pool, key, userId });
}

await userStore.ensureSeedUser({ username: DEFAULT_USERNAME, password: DEFAULT_PASSWORD });
const seedUser = await userStore.authenticate(DEFAULT_USERNAME, DEFAULT_PASSWORD);

async function loadExperienceModule() {
  const { pathToFileURL } = await import("node:url");
  const { access } = await import("node:fs/promises");
  const path = await import("node:path");
  const { fileURLToPath } = await import("node:url");
  const here = path.dirname(fileURLToPath(import.meta.url));
  for (const file of [path.resolve(here, "../../shared/experience.js"), path.resolve(here, "../shared/experience.js")]) {
    try {
      await access(file);
      return import(pathToFileURL(file).href);
    } catch {
      /* 本地仓库和镜像的 shared 位置不同 */
    }
  }
  throw new Error("找不到 shared/experience.js");
}

function hiddenOf(payload) {
  return Array.isArray(payload?.hiddenKnowledge) ? payload.hiddenKnowledge : [];
}

function removedOf(payload) {
  return Array.isArray(payload?.removedExperienceIds) ? payload.removedExperienceIds : [];
}

async function accountLibrary(userId, { seed = true } = {}) {
  const snap = await storeForUser(userId).getSnapshot();
  const payload = snap.payload || {};
  const hidden = hiddenOf(payload);
  const [cards, files] = await Promise.all([
    loadUserKnowledgeCards(pool, userId, hidden, { seed }),
    loadUserKnowledgeFiles(pool, userId, hidden, { seed }),
  ]);
  return { snap, payload, cards, files };
}

async function defaultAccount() {
  return userStore.findByUsername(DEFAULT_LIBRARY_USERNAME);
}

async function ownKnowledge(auth) {
  const viewerIsDefault = String(auth.username || "").toLowerCase() === DEFAULT_LIBRARY_USERNAME.toLowerCase();
  const own = await accountLibrary(auth.userId, { seed: viewerIsDefault });
  const defaults = viewerIsDefault ? null : await defaultAccount();
  const defaultFiles = defaults ? (await accountLibrary(defaults.id, { seed: true })).files : [];
  const files = ownKnowledgeFiles(own.files, defaultFiles, { viewerIsDefault });
  const removed = removedOf(own.payload);
  const learned = (Array.isArray(own.payload.experiences) ? own.payload.experiences : []).filter(
    (item) => item && !removed.includes(String(item.id))
  );
  const merged = await withLearnedNotes(files, learned);
  return { cards: await cardsFromKnowledgeFiles(merged), files: merged };
}

async function generationKnowledge(auth) {
  const defaults = await defaultAccount();
  const viewerIsDefault = defaults && Number(defaults.id) === Number(auth.userId);
  const own = await accountLibrary(auth.userId, { seed: viewerIsDefault });
  const base = defaults ? await accountLibrary(defaults.id, { seed: true }) : own;
  const ownFiles = ownKnowledgeFiles(own.files, base.files, { viewerIsDefault: Boolean(viewerIsDefault) });
  const ownCards = own.cards.filter((card) => ownFiles.some((item) => item.file === card.file));
  const cards = mergeLibraryCards(base.cards, ownCards);
  const analyses = mergeExperiences(base.payload.experiences, own.payload.experiences, [
    ...removedOf(base.payload),
    ...removedOf(own.payload),
  ]);
  const { analysesAsCards } = await loadExperienceModule();
  const learnedCards = analysesAsCards(analyses, { limit: 8 });
  const titles = new Set(cards.map((card) => card.title));
  return {
    cards: cards.concat(learnedCards.filter((card) => !titles.has(card.title))),
    files: [],
    voiceStyles: base.payload.voiceStyles && typeof base.payload.voiceStyles === "object" ? base.payload.voiceStyles : {},
    exemplars: mergeExemplars(base.payload.exemplars, viewerIsDefault ? [] : own.payload.exemplars),
    defaultUserId: defaults?.id || auth.userId,
    viewerIsDefault: Boolean(viewerIsDefault),
    ownExemplarCount: Array.isArray(own.payload.exemplars) ? own.payload.exemplars.length : 0,
  };
}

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
      let dbOk = false;
      try {
        await pool.query("SELECT 1");
        dbOk = true;
      } catch {
        dbOk = false;
      }
      sendJson(res, dbOk ? 200 : 503, {
        ok: dbOk,
        service: "desk-shoot",
        app: "/app",
        storage: "postgres",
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
    const llmStore = llmForUser(auth.userId);
    const asrStore = asrForUser(auth.userId);

    if (req.method === "GET" && pathName === "/v1/me") {
      sendJson(res, 200, { ok: true, user_id: auth.userId, user_name: auth.username });
      return;
    }

    if (req.method === "GET" && pathName === "/v1/knowledge") {
      const forGenerate = url.searchParams.get("use") === "generate";
      const shown = forGenerate ? await generationKnowledge(auth) : await ownKnowledge(auth);
      sendJson(res, 200, {
        ok: true,
        cards: shown.cards.map((card) => ({
          id: card.id,
          title: card.title,
          layer: card.layer,
          niche: card.niche,
          topics: Array.isArray(card.topics) ? card.topics : [],
          aliases: Array.isArray(card.aliases) ? card.aliases : [],
          tasks: Array.isArray(card.tasks) ? card.tasks : [],
          enforcement: card.enforcement || "",
          inject: card.inject || "",
          conflictGroup: card.conflictGroup || "",
          priority: Number(card.priority) || 0,
          summary: card.summary || "",
          status: card.status || "confirmed",
          source: card.source || "",
          sourceType: card.sourceType || "",
          file: card.file,
          body: card.body,
        })),
        files: shown.files.map((item) => ({ file: item.file, raw: item.raw })),
        ...(forGenerate ? { voiceStyles: shown.voiceStyles || {} } : {}),
      });
      return;
    }

    if (req.method === "GET" && pathName === "/v1/snapshot") {
      const snap = await store.getSnapshot();
      const payload = snap.payload && typeof snap.payload === "object" ? { ...snap.payload } : snap.payload;
      if (payload && Array.isArray(payload.deskPlans)) payload.deskPlans = mergeDeskPlansByProduct(payload.deskPlans);
      sendJson(res, 200, {
        ok: true,
        revision: snap.revision,
        updatedAt: snap.updatedAt,
        payload,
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
        let payload = body.payload;
        const keepExperiences = !Array.isArray(payload.experiences);
        const keepHidden = !Array.isArray(payload.hiddenKnowledge);
        const keepRemoved = !Array.isArray(payload.removedExperienceIds);
        const keepExemplars = !Array.isArray(payload.exemplars);
        const keepStyles = !payload.voiceStyles || typeof payload.voiceStyles !== "object";
        const keepReviews = !Array.isArray(payload.postReviews);
        const keepLessons = !Array.isArray(payload.postLessons);
        const keepComparisons = !Array.isArray(payload.postComparisons);
        if (keepExperiences || keepHidden || keepRemoved || keepExemplars || keepStyles || keepReviews || keepLessons || keepComparisons) {
          const current = await store.getSnapshot();
          const prev = current.payload || {};
          payload = { ...payload };
          if (keepExperiences && Array.isArray(prev.experiences)) payload.experiences = prev.experiences;
          if (keepHidden && Array.isArray(prev.hiddenKnowledge)) payload.hiddenKnowledge = prev.hiddenKnowledge;
          if (keepRemoved && Array.isArray(prev.removedExperienceIds)) payload.removedExperienceIds = prev.removedExperienceIds;
          if (keepExemplars && Array.isArray(prev.exemplars)) payload.exemplars = prev.exemplars;
          if (keepStyles && prev.voiceStyles && typeof prev.voiceStyles === "object") payload.voiceStyles = prev.voiceStyles;
          if (keepReviews && Array.isArray(prev.postReviews)) payload.postReviews = prev.postReviews;
          if (keepLessons && Array.isArray(prev.postLessons)) payload.postLessons = prev.postLessons;
          if (keepComparisons && Array.isArray(prev.postComparisons)) payload.postComparisons = prev.postComparisons;
        }
        if (Array.isArray(payload.deskPlans)) payload.deskPlans = mergeDeskPlansByProduct(payload.deskPlans);
        const before = await store.getSnapshot();
        const snap = await store.putSnapshot({
          expectedRevision: body.revision,
          payload,
        });
        // 这个账号新删掉的知识，只从它自己那份知识库里删掉。
        if (Array.isArray(payload.hiddenKnowledge)) {
          const prevHidden = new Set(Array.isArray(before.payload?.hiddenKnowledge) ? before.payload.hiddenKnowledge : []);
          for (const file of payload.hiddenKnowledge) {
            if (!prevHidden.has(file)) await deleteUserKnowledgeFile(pool, auth.userId, file);
          }
        }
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

    if (req.method === "POST" && pathName === "/v1/desk-plan") {
      const buf = await readBody(req, 256 * 1024);
      let body;
      try {
        body = JSON.parse(buf.toString("utf8") || "{}");
      } catch {
        sendJson(res, 400, { ok: false, error: "invalid json" });
        return;
      }
      const snap = await store.getSnapshot();
      try {
        const payload = snap.payload || {};
        const generated = await generationKnowledge(auth);
        const styleOwnerIsDefault = !generated.viewerIsDefault && generated.ownExemplarCount === 0;
        const styleStore = styleOwnerIsDefault ? storeForUser(generated.defaultUserId) : store;
        const styleSnap = styleOwnerIsDefault ? await styleStore.getSnapshot() : snap;
        const stylePayload = styleSnap.payload || {};
        const refreshed = await refreshVoiceStyle({
          form: body?.form,
          category: body?.category,
          library: generated.exemplars,
          voiceStyles: styleOwnerIsDefault ? stylePayload.voiceStyles : payload.voiceStyles,
          settings: payload.settings || {},
          llmStore,
        });
        if (refreshed.error) {
          sendJson(res, refreshed.error.status, refreshed.error.json);
          return;
        }
        let voiceStyles = refreshed.voiceStyles;
        if (refreshed.changed) {
          try {
            await styleStore.putSnapshot({
              expectedRevision: styleSnap.revision,
              payload: { ...stylePayload, voiceStyles },
            });
          } catch (error) {
            if (error?.code !== "CONFLICT") throw error;
          }
        }
        const out = await runDeskFromBody({
          body: {
            ...body,
            analyses: [],
            knowledgeCards: generated.cards,
            hiddenKnowledge: [],
            voiceStyles,
            postLessons: payload.postLessons || [],
          },
          settings: payload.settings || {},
          llmStore,
        });
        sendJson(res, out.status, out.json);
      } catch (error) {
        sendJson(res, 502, { ok: false, error: String(error?.message || error) });
      }
      return;
    }

    if (req.method === "POST" && pathName === "/v1/asr") {
      const buf = await readBody(req, 16 * 1024 * 1024);
      let body;
      try {
        body = JSON.parse(buf.toString("utf8") || "{}");
      } catch {
        sendJson(res, 400, { ok: false, error: "invalid json" });
        return;
      }
      const snap = await store.getSnapshot();
      const out = await runAsrFromBody({
        body,
        settings: snap.payload?.settings || {},
        asrStore,
      });
      sendJson(res, out.status, out.json);
      return;
    }

    if (req.method === "POST" && pathName === "/v1/voice-style") {
      const buf = await readBody(req, 512 * 1024);
      let body;
      try {
        body = JSON.parse(buf.toString("utf8") || "{}");
      } catch {
        sendJson(res, 400, { ok: false, error: "invalid json" });
        return;
      }
      const snap = await store.getSnapshot();
      try {
        const out = await runVoiceStyle({
          body,
          settings: snap.payload?.settings || {},
          llmStore,
        });
        sendJson(res, out.status, out.json);
      } catch (error) {
        sendJson(res, 502, { ok: false, error: String(error?.message || error) });
      }
      return;
    }

    if (req.method === "POST" && pathName === "/v1/script-analysis") {
      const buf = await readBody(req, 256 * 1024);
      let body;
      try {
        body = JSON.parse(buf.toString("utf8") || "{}");
      } catch {
        sendJson(res, 400, { ok: false, error: "invalid json" });
        return;
      }
      const snap = await store.getSnapshot();
      try {
        const out = await runScriptAnalysis({
          body,
          settings: snap.payload?.settings || {},
          llmStore,
        });
        sendJson(res, out.status, out.json);
      } catch (error) {
        sendJson(res, 502, { ok: false, error: String(error?.message || error) });
      }
      return;
    }

    if (req.method === "POST" && pathName === "/v1/post-review") {
      const buf = await readBody(req, 18 * 1024 * 1024);
      let body;
      try { body = JSON.parse(buf.toString("utf8") || "{}"); }
      catch { sendJson(res, 400, { ok: false, error: "invalid json" }); return; }
      const snap = await store.getSnapshot();
      try {
        const out = await runPostReview({ body: { ...(body || {}), hiddenKnowledge: [] }, settings: snap.payload?.settings || {}, llmStore, knowledgeScope: { loadCards: async () => (await generationKnowledge(auth)).cards } });
        sendJson(res, out.status, out.json);
      } catch (error) { sendJson(res, 502, { ok: false, error: String(error?.message || error) }); }
      return;
    }
    if (req.method === "POST" && pathName === "/v1/post-compare") {
      const buf = await readBody(req, 2 * 1024 * 1024);
      let body;
      try { body = JSON.parse(buf.toString("utf8") || "{}"); }
      catch { sendJson(res, 400, { ok: false, error: "invalid json" }); return; }
      const snap = await store.getSnapshot();
      try {
        const out = await runPostCompare({ body: { ...(body || {}), hiddenKnowledge: [] }, settings: snap.payload?.settings || {}, llmStore, knowledgeScope: { loadCards: async () => (await generationKnowledge(auth)).cards } });
        sendJson(res, out.status, out.json);
      } catch (error) { sendJson(res, 502, { ok: false, error: String(error?.message || error) }); }
      return;
    }
    if (req.method === "POST" && pathName === "/v1/caption-meta") {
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
        const out = await runCaptionMetaFromBody({
          body,
          settings: snap.payload?.settings || {},
          llmStore,
        });
        sendJson(res, out.status, out.json);
      } catch (error) {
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
          llmStore,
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
  console.log(`[sync-server] listening on :${PORT} data=${DATA_DIR} db=postgres auth=user-login web=/app`);
});