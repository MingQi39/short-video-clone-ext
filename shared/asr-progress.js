/**
 * 豆包录音文件识别只回「排队 / 处理中 / 成功」，没有百分比。
 * 进度按真实阶段折算：下载看字节，转写按已等待时间往前走，完成前停在 96% 以内。
 */

const DOWNLOAD_START = 6;
const DOWNLOAD_END = 34;
const RECOGNIZE_START = 60;
const RECOGNIZE_END = 96;
const RECOGNIZE_KNEE_MS = 20000;

const PHASE_PERCENT = {
  prepare: 4,
  extract: 36,
  decode: 44,
  submit: 52,
  save: 98,
  done: 100,
};

const PHASE_LABEL = {
  prepare: "正在读取作品",
  download: "正在下载音视频",
  extract: "正在抽取音轨",
  decode: "正在解码音频",
  submit: "正在提交识别",
  recognize: "正在转写口播",
  save: "正在写入口播",
  done: "识别完成",
};

function roundPercent(n) {
  return Math.round(n * 10) / 10;
}

export function formatByteSize(bytes) {
  const n = Math.max(0, Number(bytes) || 0);
  if (n < 1024) return `${Math.round(n)} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1).replace(/\.0$/, "")} MB`;
}

export function formatElapsed(ms) {
  const sec = Math.floor(Math.max(0, Number(ms) || 0) / 1000);
  if (sec < 60) return `${sec} 秒`;
  const minutes = Math.floor(sec / 60);
  const rest = sec % 60;
  return rest ? `${minutes} 分 ${rest} 秒` : `${minutes} 分`;
}

function recognizePercent(elapsedMs) {
  const ratio = 1 - Math.exp(-Math.max(0, elapsedMs) / RECOGNIZE_KNEE_MS);
  return RECOGNIZE_START + (RECOGNIZE_END - RECOGNIZE_START) * Math.min(ratio, 0.985);
}

function recognizeElapsed(event) {
  if (Number.isFinite(Number(event.elapsedMs))) return Math.max(0, Number(event.elapsedMs));
  const maxAttempts = Math.max(1, Number(event.maxAttempts) || 30);
  const intervalMs = Math.max(1, Number(event.intervalMs) || 3000);
  const attempt = Math.max(0, Number(event.attempt) || 0);
  const waitedMs = Math.max(0, Math.min(intervalMs, Number(event.waitedMs) || 0));
  return Math.min(attempt, maxAttempts) * intervalMs + waitedMs;
}

export function buildAsrProgress(event = {}) {
  const phase = String(event.phase || "");
  const label = event.note || PHASE_LABEL[phase];
  if (!label || (PHASE_PERCENT[phase] == null && phase !== "download" && phase !== "recognize")) {
    return null;
  }

  if (phase === "download") {
    const loaded = Math.max(0, Number(event.loaded) || 0);
    const total = Math.max(0, Number(event.total) || 0);
    const stageLabel = event.note || (event.via === "page" ? "正在从作品页下载" : PHASE_LABEL.download);
    if (total > 0) {
      const ratio = Math.min(1, loaded / total);
      return {
        phase,
        percent: roundPercent(DOWNLOAD_START + (DOWNLOAD_END - DOWNLOAD_START) * ratio),
        label: stageLabel,
        detail: `${formatByteSize(loaded)} / ${formatByteSize(total)}`,
        indeterminate: false,
      };
    }
    return {
      phase,
      percent: DOWNLOAD_START,
      label: stageLabel,
      detail: loaded > 0 ? `已下载 ${formatByteSize(loaded)}` : "",
      indeterminate: true,
    };
  }

  if (phase === "recognize") {
    const elapsedMs = recognizeElapsed(event);
    const sec = Math.floor(elapsedMs / 1000);
    return {
      phase,
      percent: roundPercent(recognizePercent(elapsedMs)),
      label,
      detail: sec <= 0 ? "已提交，等待识别结果" : `已等待 ${formatElapsed(elapsedMs)}`,
      indeterminate: false,
    };
  }

  return {
    phase,
    percent: PHASE_PERCENT[phase],
    label,
    detail: event.detail || "",
    indeterminate: false,
  };
}
