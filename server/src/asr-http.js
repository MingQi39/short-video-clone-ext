import { createHash } from "node:crypto";
import { access } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

async function loadShared(name) {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    path.resolve(here, "../../shared", name),
    path.resolve(here, "../shared", name),
  ];
  for (const file of candidates) {
    try {
      await access(file);
      return import(pathToFileURL(file).href);
    } catch {
      /* 本地仓库在上两级，Docker 镜像在上一级 */
    }
  }
  throw new Error(`找不到 shared/${name}`);
}

const asr = await loadShared("asr.js");

function audioCacheKey(audioBase64) {
  const digest = createHash("sha256").update(audioBase64).digest("hex");
  return `audio:${digest}`;
}

export async function runAsrFromBody({ body, settings, asrStore }) {
  const prefs = settings && typeof settings === "object" ? settings : {};
  const audioBase64 = String(body?.audioBase64 || "").trim();
  const format = String(body?.format || "wav").trim() || "wav";
  if (audioBase64.length < 100) {
    return { status: 400, json: { ok: false, error: "没有可识别的声音" } };
  }
  const cacheKey = audioCacheKey(audioBase64);
  if (asrStore?.get) {
    try {
      const hit = await asrStore.get(cacheKey);
      if (hit?.text) {
        return { status: 200, json: { ok: true, result: { text: hit.text, cached: true } } };
      }
    } catch {
      /* 缓存读失败就继续识别 */
    }
  }
  const apiKey = String(prefs.asrApiKey || "").trim();
  if (!apiKey) {
    return { status: 400, json: { ok: false, error: "请先在设置里填写豆包语音 Key" } };
  }
  try {
    const result = await asr.transcribeAudioData({
      apiKey,
      audioBase64,
      formats: [format],
      resourceId: String(prefs.asrResourceId || "").trim() || asr.DEFAULT_ASR_RESOURCE_ID,
    });
    const text = String(result?.text || "").trim();
    if (text && asrStore?.put) {
      await asrStore.put(cacheKey, { text }).catch(() => {});
    }
    return { status: 200, json: { ok: true, result: { text, cached: false } } };
  } catch (error) {
    const message = String(error?.message || error || "识别失败");
    if (error?.code === "BAD_INPUT" || /请先配置|没有可上传|未指定/.test(message)) {
      return { status: 400, json: { ok: false, error: message } };
    }
    return { status: 502, json: { ok: false, error: message } };
  }
}
