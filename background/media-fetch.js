import { refererForMediaUrl } from "../shared/asr.js";

const REFERER_RULE_ID = 87021;
const MAX_MEDIA_BYTES = 30 * 1024 * 1024;

function mediaBytesLookWrong(bytes) {
  if (!bytes?.length || bytes.length < 256) return "下载到的音视频为空或过短";
  if (bytes[0] === 0x3c) return "音视频地址返回了网页而不是媒体文件";
  if (bytes[0] === 0x7b) {
    const head = new TextDecoder().decode(bytes.subarray(0, 180));
    if (/error|status_code|status_msg/i.test(head)) return "音视频地址返回了错误信息而不是媒体文件";
  }
  return "";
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
              resourceTypes: ["xmlhttprequest"],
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

/** 用扩展自己的网络权限把直链下到本地。豆包服务器拉抖音 CDN 会 45000006。 */
export async function downloadMediaBytes(url, { maxBytes = MAX_MEDIA_BYTES } = {}) {
  const target = String(url || "").trim();
  if (!/^https?:\/\//i.test(target)) throw new Error("音视频地址不是 http(s) 链接");

  return withMediaReferer(target, async () => {
    const init = {
      credentials: "include",
      redirect: "follow",
      cache: "no-store",
    };
    if (typeof AbortSignal !== "undefined" && AbortSignal.timeout) {
      init.signal = AbortSignal.timeout(45000);
    }
    let res;
    try {
      res = await fetch(target, init);
    } catch (e) {
      const msg = String(e?.message || e);
      if (/aborted|timeout|timed out/i.test(msg)) throw new Error("下载音视频超时，请刷新作品页后重试");
      throw new Error(`下载音视频失败：${msg}`);
    }
    if (!res.ok) throw new Error(`本机下载音视频失败 HTTP ${res.status}`);
    const type = String(res.headers.get("content-type") || "").toLowerCase();
    if (type.includes("text/html") || type.includes("application/json")) {
      throw new Error(`音视频地址返回的不是媒体（${type.split(";")[0]}）`);
    }
    const declared = Number(res.headers.get("content-length") || 0);
    if (declared > maxBytes) throw new Error("音视频超过 30MB，无法直传识别。请换较短的视频，或手动粘贴口播");
    const buf = await res.arrayBuffer();
    if (buf.byteLength > maxBytes) {
      throw new Error("音视频超过 30MB，无法直传识别。请换较短的视频，或手动粘贴口播");
    }
    const bytes = new Uint8Array(buf);
    const wrong = mediaBytesLookWrong(bytes);
    if (wrong) throw new Error(wrong);
    return bytes;
  });
}
