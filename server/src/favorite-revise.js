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

const settingsMod = await loadShared("settings.js");
const llm = await loadShared("llm.js");
const favorites = await loadShared("favorites.js");
const niche = await loadShared("niche-research.js");
const optimize = await loadShared("optimize-run.js");
const viral = await loadShared("viral-score.js");
const scorePrompt = await loadShared("score-prompt.js");
const parseScore = await loadShared("parse-score.js");
const best = await loadShared("optimize-best.js");

function fail(status, error) {
  return { status, json: { ok: false, error } };
}

function revisionMessage(result) {
  const row = result.optimization?.results?.[0];
  let message = row ? best.describeOptimizeResult(row).text : "已改写";
  const attempts = Number(result.optimization?.attempts || 0);
  if (attempts > 1 && !/没按你的要求/.test(message)) {
    message += `（试了 ${attempts} 轮，留下分数最高的）`;
  }
  return message.replace("卡片仍是原文", "这条仍是原文");
}

export async function reviseFavoriteFromParts({ item, settings, nicheResearch, note, complete }) {
  if (!item?.id || !item.script) return fail(404, "找不到这条收藏");
  const prefs = settings && typeof settings === "object" ? settings : {};
  const nicheName = String(item.niche || prefs.defaultNiche || "").trim();
  const durationSec = prefs.defaultDurationSec || 30;
  const check = settingsMod.validateSettingsForGenerate(prefs, {
    niche: nicheName,
    durationSec,
  });
  if (!check.ok) {
    const missingModel = check.errors.some((line) => /API|模型|服务商/.test(line));
    return fail(
      400,
      missingModel ? "请先在电脑扩展里填好对话模型和 API Key，并同步到云端" : check.errors.join("；")
    );
  }

  let run = complete;
  if (!run) {
    run = ({ messages, temperature }) =>
      llm.chatCompletions({
        apiBaseUrl: check.apiBaseUrl,
        apiKey: String(prefs.apiKey || "").trim(),
        model: String(prefs.model || "").trim(),
        temperature,
        messages,
      });
  }

  const script = optimize.normalizeOptimizeScript(item.script);
  const optimizeNote = String(note || "").trim().slice(0, 1000);
  const research = nicheResearch && typeof nicheResearch === "object" ? nicheResearch : {};
  const nichePractice = niche.formatNicheBriefForPrompt(research[niche.nicheKey(nicheName)]);
  const minLine = settingsMod.normalizeMinViralScore(prefs.minViralScore);
  const minViralScore = minLine.ok ? minLine.value : 60;
  const platform = item.platform || "unknown";

  const result = await optimize.runScriptOptimizeLoop({
    items: [{ script }],
    minViralScore,
    followNote: Boolean(optimizeNote),
    optimizeNote,
    rewrite: (roundItems, round) =>
      optimize.rewriteOptimizedScripts({
        complete: run,
        platform,
        niche: nicheName,
        durationSec: check.durationSec,
        minViralScore,
        optimizeNote,
        nichePractice,
        settings: prefs,
        items: roundItems,
        round,
      }),
    score: async (scripts) => {
      const userPrompt = scorePrompt.buildViralScorePrompt({
        platform,
        niche: nicheName,
        durationSec: check.durationSec,
        scripts,
      });
      const raw = await run({
        messages: [
          { role: "system", content: viral.SCORE_SYSTEM },
          { role: "user", content: userPrompt },
        ],
        temperature: 0.1,
      });
      const parsed = parseScore.parseViralScoreOutput(raw);
      if (!parsed.length) throw new Error("爆款评分解析失败，请重试或查看模型原文");
      return parseScore.mergeViralScores(scripts, parsed);
    },
  });

  const nextScript = result.scripts[0];
  const unchanged = favorites.scriptFingerprint(nextScript) === favorites.scriptFingerprint(item.script);
  let message = revisionMessage(result);
  if (!result.viralScoringOk) {
    const why = result.viralScoringError || "重新评分失败";
    if (unchanged) return fail(502, why);
    message += `。后面有一轮评分没完成：${why}`;
  }
  return {
    status: 200,
    json: {
      ok: true,
      unchanged,
      message,
      script: nextScript,
      minViralScore,
    },
  };
}

export async function commitRevisedFavorite(store, id, script) {
  let lastError;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const snap = await store.getSnapshot();
    const payload = snap.payload && typeof snap.payload === "object" ? { ...snap.payload } : {};
    const list = Array.isArray(payload.favoriteScripts) ? payload.favoriteScripts : [];
    let favoriteScripts;
    try {
      favoriteScripts = favorites.replaceFavoriteScript(list, id, script);
    } catch (error) {
      if (error?.code === "NOT_FOUND" || error?.code === "BAD_INPUT") {
        return { status: error.code === "NOT_FOUND" ? 404 : 400, json: { ok: false, error: error.message } };
      }
      throw error;
    }
    try {
      const saved = await store.putSnapshot({
        expectedRevision: snap.revision,
        payload: { ...payload, favoriteScripts },
      });
      return {
        status: 200,
        revision: saved.revision,
        updatedAt: saved.updatedAt,
        item: favoriteScripts.find((row) => row.id === id) || null,
      };
    } catch (error) {
      lastError = error;
      if (error?.code !== "CONFLICT") throw error;
    }
  }
  const error = lastError || new Error("revision conflict");
  error.code = "CONFLICT";
  throw error;
}
