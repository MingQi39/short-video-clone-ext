import { bytesFromBase64, refererForMediaUrl, sniffAudioContainer } from "../shared/asr.js";
import {
  mp4HasFtyp,
  mp4HasMoov,
  mp4MediaLooksUsable,
  trimToMp4Start,
} from "../shared/mp4-aac.js";

const REFERER_RULE_ID = 87021;
const MAX_MEDIA_BYTES = 30 * 1024 * 1024;
const MAX_DOWNLOAD_PARTS = 40;
const RANGE_CHUNK_BYTES = 1024 * 1024;
const TAIL_PROBE_BYTES = 8 * 1024 * 1024;

function isDouyinLikeMediaUrl(url) {
  return /douyin|douyinvod|bytecdn|snssdk|zjcdn|ixigua/i.test(String(url || ""));
}

function parseDouyinApiError(bytes) {
  if (!bytes?.length || bytes[0] !== 0x7b) return "";
  try {
    const text = new TextDecoder().decode(bytes.subarray(0, Math.min(bytes.length, 8192)));
    const body = JSON.parse(text);
    if (body?.status_code != null && body.status_code !== 0) {
      const tip = String(body.status_msg || body.message || "").trim();
      return `音视频接口返回错误 ${body.status_code}${tip ? `：${tip}` : ""}`;
    }
  } catch {
    const head = new TextDecoder().decode(bytes.subarray(0, 180));
    if (/error|status_code|status_msg/i.test(head)) return "音视频地址返回了错误信息而不是媒体文件";
  }
  return "";
}

function mediaBytesLookWrong(bytes, url = "") {
  const raw = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes || []);
  if (!raw?.length || raw.length < 256) return "下载到的音视频为空或过短";
  if (raw[0] === 0x3c) return "音视频地址返回了网页而不是媒体文件";
  const apiErr = parseDouyinApiError(raw);
  if (apiErr) return apiErr;

  let body = trimToMp4Start(raw);
  if (body[0] === 0x46 && body[1] === 0x4c && body[2] === 0x56) {
    return "下载到的是 FLV 流，当前仅支持 MP3/M4A/WAV/MP4，请刷新后重试或手动粘贴口播";
  }

  const sniff = sniffAudioContainer(body);
  if (sniff === "mp3" || sniff === "wav" || sniff === "ogg") return "";

  const expectMp4 = sniff === "mp4" || sniff === "m4a" || isDouyinLikeMediaUrl(url);
  if (expectMp4) {
    const issue = mp4MediaLooksUsable(body);
    if (issue) return issue;
    return "";
  }

  if (isDouyinLikeMediaUrl(url)) {
    const magic = body.length >= 8 ? String.fromCharCode(body[4], body[5], body[6], body[7]) : "????";
    return `下到的不是 MP4 音轨（魔数 ${magic}），可能是播放器缓存分片`;
  }
  return "";
}

function humanFetchError(error) {
  const msg = String(error?.message || error || "");
  if (/failed to fetch|networkerror|network error|load failed/i.test(msg)) {
    return new Error(
      "网络请求失败（Failed to fetch）。请保持抖音作品页已打开并登录，刷新后重试；仍失败可手动粘贴口播。"
    );
  }
  return error instanceof Error ? error : new Error(msg);
}

/** 只有抖音主站 play 接口能在作品页同源 fetch；CDN 跨域会 Failed to fetch。 */
function shouldUseTabFallback(url) {
  try {
    const u = new URL(String(url || ""));
    return /(^|\.)douyin\.com$/i.test(u.hostname) && /\/aweme\/v1\/play\/?/i.test(u.pathname);
  } catch {
    return false;
  }
}

function shouldRetryInPage(message) {
  return /缺少 ftyp|不是 MP4|魔数|播放器|不是媒体|接口返回错误|HTTP 403|HTTP 40|failed to fetch|networkerror/i.test(
    String(message || "")
  );
}

async function cookieHeaderForUrl(url) {
  const cookies = globalThis.chrome?.cookies;
  if (!cookies?.getAll) return "";
  try {
    if (!/douyin|snssdk|iesdouyin|xiaohongshu|xhscdn/i.test(String(url || ""))) return "";
    const { protocol, host } = new URL(url);
    const list = await cookies.getAll({ url: `${protocol}//${host}/` });
    if (!list?.length) return "";
    return list.map((c) => `${c.name}=${c.value}`).join("; ");
  } catch {
    return "";
  }
}

async function enrichInit(url, init = {}) {
  const headers = { ...(init.headers || {}) };
  const cookie = await cookieHeaderForUrl(url);
  if (cookie) headers.Cookie = cookie;
  headers.Referer = refererForMediaUrl(url);
  return { ...init, headers };
}

async function mediaFetch(url, init = {}) {
  try {
    return await fetch(url, await enrichInit(url, init));
  } catch (e) {
    throw humanFetchError(e);
  }
}

function parseContentRangeTotal(header) {
  const m = String(header || "").match(/\/(\d+)\s*$/);
  return m ? Number(m[1]) : 0;
}

/** Content-Range 标准写法是 `bytes 1685160-2000000/6574922`，不是 `bytes=`。 */
export function contentRangeStart(header) {
  const m = String(header || "").match(/bytes[=\s]+(\d+)\s*-/i);
  return m ? Number(m[1]) : 0;
}

export function bustMediaCacheQuery(url) {
  try {
    const parsed = new URL(String(url || ""));
    parsed.searchParams.set("__svc", String(Date.now()));
    return parsed.toString();
  } catch {
    return String(url || "");
  }
}

function parseContentRangeStart(header) {
  return contentRangeStart(header);
}

function makeMediaFetchInit(cacheMode) {
  const baseInit = {
    credentials: "include",
    redirect: "follow",
    cache: cacheMode || "no-store",
  };
  if (typeof AbortSignal !== "undefined" && AbortSignal.timeout) {
    baseInit.signal = AbortSignal.timeout(90000);
  }
  return baseInit;
}

async function withMediaReferer(url, run) {
  const referer = refererForMediaUrl(url);
  const dnr = globalThis.chrome?.declarativeNetRequest;
  const extensionId = globalThis.chrome?.runtime?.id;
  const canRewrite = Boolean(dnr?.updateSessionRules && extensionId);
  let ruleOn = false;
  if (canRewrite) {
    try {
      await dnr.updateSessionRules({
        removeRuleIds: [REFERER_RULE_ID],
        addRules: [
          {
            id: REFERER_RULE_ID,
            priority: 1,
            action: {
              type: "modifyHeaders",
              requestHeaders: [{ header: "Referer", operation: "set", value: referer }],
            },
            condition: {
              initiatorDomains: [extensionId],
              resourceTypes: ["xmlhttprequest", "other", "media"],
            },
          },
        ],
      });
      ruleOn = true;
    } catch {
      ruleOn = false;
    }
  }
  try {
    return await run();
  } finally {
    if (ruleOn) {
      await dnr.updateSessionRules({ removeRuleIds: [REFERER_RULE_ID] }).catch(() => {});
    }
  }
}

async function fetchRange(target, baseInit, rangeHeader) {
  return mediaFetch(target, {
    ...baseInit,
    headers: { ...(baseInit.headers || {}), Range: rangeHeader },
  });
}

async function probeTotalSize(target, baseInit) {
  try {
    const headRes = await mediaFetch(target, { ...baseInit, method: "HEAD" });
    if (headRes.ok) {
      const len = Number(headRes.headers.get("content-length") || 0);
      if (len > 0) return len;
    }
  } catch {
    /* 部分 CDN 不支持 HEAD */
  }
  try {
    const res = await fetchRange(target, baseInit, "bytes=0-0");
    const total = parseContentRangeTotal(res.headers.get("content-range"));
    if (total > 0) return total;
  } catch {
    /* ignore */
  }
  return 0;
}

function createDownloadReporter(onProgress) {
  let lastEmit = 0;
  return (loaded, total, force = false) => {
    if (!onProgress) return;
    const now = Date.now();
    if (!force && lastEmit && now - lastEmit < 200) return;
    lastEmit = now;
    onProgress({ loaded, total: total || 0 });
  };
}

async function readResponseBytes(res, onReceived) {
  if (!res.body?.getReader) {
    const buf = await res.arrayBuffer();
    onReceived?.(buf.byteLength);
    return buf;
  }
  const reader = res.body.getReader();
  const chunks = [];
  let received = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value?.byteLength) continue;
    chunks.push(value);
    received += value.byteLength;
    onReceived?.(received);
  }
  if (chunks.length === 1) {
    const only = chunks[0];
    return only.buffer.slice(only.byteOffset, only.byteOffset + only.byteLength);
  }
  const out = new Uint8Array(received);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out.buffer;
}

async function downloadByRanges(target, baseInit, total, maxBytes, onProgress) {
  if (total > maxBytes) {
    throw new Error("音视频超过 30MB，无法直传识别。请换较短的视频，或手动粘贴口播");
  }
  const report = createDownloadReporter(onProgress);
  report(0, total, true);
  const out = new Uint8Array(total);
  let written = 0;
  while (written < total) {
    const end = Math.min(total - 1, written + RANGE_CHUNK_BYTES - 1);
    const res = await fetchRange(target, baseInit, `bytes=${written}-${end}`);
    if (!(res.ok || res.status === 206)) {
      throw new Error(`分段下载音视频失败 HTTP ${res.status}`);
    }
    const chunk = new Uint8Array(await res.arrayBuffer());
    if (!chunk.length) break;
    const at = written;
    out.set(chunk, at);
    written += chunk.length;
    report(written, total, written >= total);
    const want = end - at + 1;
    if (chunk.length < want) break;
  }
  report(written, total, true);
  return out.subarray(0, written);
}

/** ftyp 在头、moov 常在尾的抖音 MP4：先探总长再分段拉全文件。 */
async function ensureCompleteMp4(target, baseInit, bytes, maxBytes, onProgress) {
  if (mp4HasMoov(bytes)) return bytes;
  if (!mp4HasFtyp(bytes)) return bytes;

  let total = await probeTotalSize(target, baseInit);
  if (total > bytes.length && total <= maxBytes) {
    try {
      return await downloadByRanges(target, baseInit, total, maxBytes, onProgress);
    } catch {
      /* 继续尝试尾段探测 */
    }
  }

  const tailRes = await fetchRange(target, baseInit, `bytes=-${TAIL_PROBE_BYTES}`);
  if (!(tailRes.ok || tailRes.status === 206)) return bytes;
  const tailBytes = new Uint8Array(await tailRes.arrayBuffer());
  const tailTotal =
    parseContentRangeTotal(tailRes.headers.get("content-range")) || total;
  const tailStart =
    parseContentRangeStart(tailRes.headers.get("content-range")) ||
    Math.max(0, tailTotal - tailBytes.length);

  if (mp4HasMoov(tailBytes) && tailTotal > bytes.length && tailTotal <= maxBytes) {
    try {
      return await downloadByRanges(target, baseInit, tailTotal, maxBytes, onProgress);
    } catch {
      /* 尽量用头+尾拼出可解析文件 */
    }
  }

  if (tailTotal > 0 && tailStart >= bytes.length) {
    const merged = new Uint8Array(tailTotal);
    merged.set(bytes, 0);
    merged.set(tailBytes, tailStart);
    if (mp4HasMoov(merged)) return merged;
  }

  if (tailTotal > bytes.length && tailTotal <= maxBytes) {
    try {
      return await downloadByRanges(target, baseInit, tailTotal, maxBytes, onProgress);
    } catch {
      return bytes;
    }
  }

  return bytes;
}

/** 用扩展自己的网络权限把直链下到本地。豆包服务器拉抖音 CDN 会 45000006。 */
async function downloadMediaBytesAttempt(url, { maxBytes = MAX_MEDIA_BYTES, onProgress, cacheMode, forceStartRange } = {}) {
  const target = String(url || "").trim();
  if (!/^https?:\/\//i.test(target)) throw new Error("音视频地址不是 http(s) 链接");

  return withMediaReferer(target, async () => {
    const baseInit = makeMediaFetchInit(cacheMode);
    const report = createDownloadReporter(onProgress);
    report(0, 0, true);

    let res;
    let offset = 0;
    let expectedTotal = 0;
    const parts = [];

    for (let part = 0; part < MAX_DOWNLOAD_PARTS; part++) {
      const init = { ...baseInit, headers: {} };
      if (offset > 0 || forceStartRange) init.headers.Range = `bytes=${offset}-`;

      try {
        res = await mediaFetch(target, init);
      } catch (e) {
        const msg = String(e?.message || e);
        if (/aborted|timeout|timed out/i.test(msg)) throw new Error("下载音视频超时，请刷新作品页后重试");
        throw humanFetchError(e);
      }

      if (offset === 0 && !res.ok) throw new Error(`本机下载音视频失败 HTTP ${res.status}`);
      if (offset > 0 && res.status !== 206 && res.status !== 200) {
        throw new Error(`本机续传音视频失败 HTTP ${res.status}`);
      }

      if (offset === 0) {
        const type = String(res.headers.get("content-type") || "").toLowerCase();
        if (
          type.includes("text/html") ||
          type.includes("text/css") ||
          type.includes("javascript") ||
          type.includes("image/") ||
          type.includes("font/") ||
          type.includes("application/json")
        ) {
          throw new Error(`音视频地址返回的不是媒体（${type.split(";")[0]}）`);
        }
        const rangeHeader = res.headers.get("content-range");
        if (rangeHeader && contentRangeStart(rangeHeader) !== 0) {
          throw new Error("下载结果不是 MP4（缺少 ftyp）");
        }
      }

      const rangeTotal = parseContentRangeTotal(res.headers.get("content-range"));
      const declared = Number(res.headers.get("content-length") || 0);
      if (rangeTotal > 0) expectedTotal = rangeTotal;
      else if (offset === 0 && declared > 0 && res.status === 200) expectedTotal = declared;
      else if (offset > 0 && declared > 0) {
        expectedTotal = Math.max(expectedTotal, offset + declared);
      }

      if (expectedTotal > maxBytes) {
        throw new Error("音视频超过 30MB，无法直传识别。请换较短的视频，或手动粘贴口播");
      }

      const buf = await readResponseBytes(res, (received) => {
        report(offset + received, expectedTotal);
      });
      if (!buf.byteLength && offset === 0) throw new Error("下载到的音视频为空");
      if (buf.byteLength) parts.push(new Uint8Array(buf));
      offset += buf.byteLength;
      report(offset, expectedTotal, true);

      if (expectedTotal > 0 && offset >= expectedTotal) break;
      if (!expectedTotal && res.status === 200) break;
      if (!buf.byteLength) break;
      if (expectedTotal > 0 && offset < expectedTotal) continue;
      break;
    }

    let bytes;
    if (parts.length === 1) bytes = parts[0];
    else {
      const totalLen = parts.reduce((n, p) => n + p.length, 0);
      bytes = new Uint8Array(totalLen);
      let o = 0;
      for (const p of parts) {
        bytes.set(p, o);
        o += p.length;
      }
    }

    if (bytes.byteLength > maxBytes) {
      throw new Error("音视频超过 30MB，无法直传识别。请换较短的视频，或手动粘贴口播");
    }

    bytes = trimToMp4Start(bytes);
    bytes = await ensureCompleteMp4(target, baseInit, bytes, maxBytes, onProgress);

    const wrong = mediaBytesLookWrong(bytes, target);
    if (wrong) throw new Error(wrong);
    return bytes;
  });
}

export async function downloadMediaBytes(url, options = {}) {
  try {
    return await downloadMediaBytesAttempt(url, options);
  } catch (error) {
    const msg = String(error?.message || error || "");
    if (options.cacheBustTried || !/缺少 ftyp|不是 MP4/.test(msg)) throw error;
    const busted = bustMediaCacheQuery(url);
    if (!busted || busted === String(url || "")) throw error;
    return downloadMediaBytesAttempt(busted, {
      ...options,
      cacheBustTried: true,
      cacheMode: "reload",
      forceStartRange: true,
    });
  }
}

async function fetchMediaBytesFromTab(tabId, url, maxBytes, onProgress) {
  if (!chrome.scripting?.executeScript) {
    throw new Error("当前环境不支持页面内下载，请重新加载扩展后重试");
  }
  let rows;
  try {
    rows = await chrome.scripting.executeScript({
      target: { tabId },
      world: "MAIN",
      func: async (mediaUrl, limit) => {
        const res = await fetch(mediaUrl, {
          credentials: "include",
          redirect: "follow",
          cache: "no-store",
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const buf = await res.arrayBuffer();
        if (!buf.byteLength) throw new Error("下载到的音视频为空");
        if (buf.byteLength > limit) throw new Error("TOO_LARGE");
        const bytes = new Uint8Array(buf);
        let binary = "";
        const step = 0x8000;
        for (let i = 0; i < bytes.length; i += step) {
          binary += String.fromCharCode(...bytes.subarray(i, i + step));
        }
        return btoa(binary);
      },
      args: [url, maxBytes],
    });
  } catch (e) {
    throw humanFetchError(e);
  }
  const row = rows?.[0];
  if (row?.error) throw humanFetchError(new Error(row.error.message || "作品页内下载失败"));
  if (!row?.result) throw new Error("作品页内下载未返回数据");

  return withMediaReferer(url, async () => {
    const baseInit = makeMediaFetchInit();
    let bytes = bytesFromBase64(row.result);
    if (bytes.byteLength > maxBytes) {
      throw new Error("音视频超过 30MB，无法直传识别。请换较短的视频，或手动粘贴口播");
    }
    bytes = trimToMp4Start(bytes);
    bytes = await ensureCompleteMp4(url, baseInit, bytes, maxBytes, onProgress);
    const wrong = mediaBytesLookWrong(bytes, url);
    if (wrong) throw new Error(wrong);
    return bytes;
  });
}

/** 扩展后台拉取失败时，改由作品页同源 fetch（带登录 Cookie）。 */
export async function downloadMediaBytesWithTabFallback(url, { maxBytes = MAX_MEDIA_BYTES, tabId, onProgress } = {}) {
  try {
    return await downloadMediaBytes(url, { maxBytes, onProgress });
  } catch (e) {
    const msg = String(e?.message || e);
    if (!tabId || !shouldUseTabFallback(url) || !shouldRetryInPage(msg)) {
      throw humanFetchError(e);
    }
    onProgress?.({ loaded: 0, total: 0, via: "page" });
    return fetchMediaBytesFromTab(tabId, url, maxBytes, onProgress);
  }
}