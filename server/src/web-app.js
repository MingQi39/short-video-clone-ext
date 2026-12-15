import { access, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const webRoot = path.resolve(here, "../web");

/** 浏览器可加载的纯函数模块。不要把 local-defaults 或任何密钥文件放进来。 */
export const VENDOR_FILES = new Set([
  "favorites.js",
  "published.js",
  "creator-stats.js",
  "performance-advice.js",
  "script-text.js",
  "markdown-lite.js",
  "providers.js",
  "pick-product.js",
  "pick-image.js",
]);

const WEB_FILES = new Map([
  ["/app", "index.html"],
  ["/app/index.html", "index.html"],
  ["/app/app.js", "app.js"],
  ["/app/app.css", "app.css"],
  ["/app/settings-edit.js", "settings-edit.js"],
  ["/app/session-policy.js", "session-policy.js"],
  ["/app/manifest.webmanifest", "manifest.webmanifest"],
]);

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
};

export function webRedirectTarget(pathname, search = "") {
  if (pathname === "/app") return `app/${search || ""}`;
  return null;
}

export function resolveWebPath(pathname) {
  const pathName = String(pathname || "").replace(/\/+$/, "") || "/";
  if (pathName.includes("..") || pathName.includes("\\") || pathName.includes("\0")) {
    return pathName.startsWith("/app") ? { missing: true } : null;
  }
  if (WEB_FILES.has(pathName)) return { kind: "web", name: WEB_FILES.get(pathName) };
  if (!pathName.startsWith("/app")) return null;
  const vendor = pathName.match(/^\/app\/vendor\/([a-z0-9.-]+)$/);
  if (!vendor) return { missing: true };
  if (!VENDOR_FILES.has(vendor[1])) return { missing: true };
  return { kind: "vendor", name: vendor[1] };
}

async function findSharedRoot() {
  const candidates = [path.resolve(here, "../../shared"), path.resolve(here, "../shared")];
  for (const dir of candidates) {
    try {
      await access(path.join(dir, "favorites.js"));
      return dir;
    } catch {
      /* 下一个候选目录 */
    }
  }
  return null;
}

let sharedRootPromise;
function sharedRoot() {
  if (!sharedRootPromise) sharedRootPromise = findSharedRoot();
  return sharedRootPromise;
}

function contentType(name) {
  return TYPES[path.extname(name)] || "application/octet-stream";
}

function sendBytes(res, method, body, type) {
  res.writeHead(200, {
    "Content-Type": type,
    "Content-Length": body.length,
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
  });
  res.end(method === "HEAD" ? undefined : body);
}

function sendText(res, method, status, text) {
  const body = Buffer.from(text);
  res.writeHead(status, {
    "Content-Type": "text/plain; charset=utf-8",
    "Content-Length": body.length,
    "Cache-Control": "no-store",
  });
  res.end(method === "HEAD" ? undefined : body);
}

export async function tryServeWebApp(req, res, rawPathname, search = "") {
  if (req.method !== "GET" && req.method !== "HEAD") return false;
  const redirect = webRedirectTarget(rawPathname, search);
  if (redirect) {
    res.writeHead(302, { Location: redirect, "Cache-Control": "no-store" });
    res.end();
    return true;
  }
  const hit = resolveWebPath(rawPathname);
  if (!hit) return false;
  if (hit.missing) {
    sendText(res, req.method, 404, "not found");
    return true;
  }
  const root = hit.kind === "web" ? webRoot : await sharedRoot();
  if (!root) {
    sendText(res, req.method, 404, "web assets missing");
    return true;
  }
  const file = path.resolve(root, hit.name);
  const rel = path.relative(root, file);
  if (rel.startsWith("..") || path.isAbsolute(rel)) {
    sendText(res, req.method, 404, "not found");
    return true;
  }
  try {
    const body = await readFile(file);
    sendBytes(res, req.method, body, contentType(hit.name));
  } catch {
    sendText(res, req.method, 404, "not found");
  }
  return true;
}
