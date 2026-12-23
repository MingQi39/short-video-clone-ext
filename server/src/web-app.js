import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const distRoot = path.resolve(here, "../web/dist");

/** 这些模块打进前端包，不再单独下发。保留名单只为确认密钥文件不在其中。 */
export const VENDOR_FILES = new Set([
  "providers.js",
  "pick-product.js",
  "pick-image.js",
  "desk-plan.js",
  "experience.js",
]);

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".woff2": "font/woff2",
};

export function webRedirectTarget(pathname, search = "") {
  if (pathname === "/app") return `app/${search || ""}`;
  return null;
}

function webAsset(rel) {
  if (rel === "index.html" || rel === "manifest.webmanifest") return { kind: "web", name: rel };
  if (/^assets\/[A-Za-z0-9._-]+$/.test(rel)) return { kind: "asset", name: rel };
  return { missing: true };
}

function safeRelative(raw) {
  let rel = raw;
  try {
    rel = decodeURIComponent(raw);
  } catch {
    return null;
  }
  if (!rel || rel.includes("..") || rel.includes("\\") || rel.includes("\0") || rel.startsWith("/")) return null;
  return rel;
}

export function resolveWebPath(pathname) {
  const pathName = String(pathname || "");
  if (pathName.includes("..") || pathName.includes("\\") || pathName.includes("\0")) {
    return pathName.startsWith("/app") || pathName.startsWith("/assets") || pathName === "/" ? { missing: true } : null;
  }
  const trimmed = pathName.replace(/\/+$/, "") || "/";
  if (trimmed === "/" || trimmed === "/app") return { kind: "web", name: "index.html" };
  if (trimmed === "/manifest.webmanifest") return { kind: "web", name: "manifest.webmanifest" };
  if (trimmed.startsWith("/assets/")) {
    const rel = safeRelative(trimmed.slice(1));
    return rel ? webAsset(rel) : { missing: true };
  }
  if (!trimmed.startsWith("/app/")) return null;
  const rel = safeRelative(trimmed.slice("/app/".length));
  if (!rel) return { missing: true };
  return webAsset(rel);
}

function contentType(name) {
  return TYPES[path.extname(name)] || "application/octet-stream";
}

function sendBytes(res, method, body, type, cache) {
  res.writeHead(200, {
    "Content-Type": type,
    "Content-Length": body.length,
    "Cache-Control": cache,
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
  const file = path.resolve(distRoot, hit.name);
  const rel = path.relative(distRoot, file);
  if (rel.startsWith("..") || path.isAbsolute(rel)) {
    sendText(res, req.method, 404, "not found");
    return true;
  }
  try {
    const body = await readFile(file);
    const cache = hit.name === "index.html" ? "no-store" : "public, max-age=31536000, immutable";
    sendBytes(res, req.method, body, contentType(hit.name), cache);
  } catch {
    sendText(res, req.method, 404, "not found");
  }
  return true;
}
