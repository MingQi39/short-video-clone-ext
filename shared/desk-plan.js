/**
 * 零食、饮品桌拍：画面脚本和封面。
 * 只展示时一条文案全程贴着。口播时配音跟着画面走。
 */

import { citationLabel, parseCitations } from "./knowledge.js";

export const DESK_CATEGORIES = ["零食", "饮品"];
export const DESK_DURATIONS = [15, 28];
export const DESK_FORMS = [
  { id: "show", label: "只展示" },
  { id: "voice", label: "口播+展示" },
];

function fail(message, code = "BAD_INPUT") {
  const error = new Error(message);
  error.code = code;
  throw error;
}

export function normalizeDeskInput(input = {}) {
  const category = String(input.category || "").trim();
  if (!DESK_CATEGORIES.includes(category)) fail("品类只能是零食或饮品");
  const name = String(input.name || "").trim();
  if (!name) fail("请填写产品名");
  if (name.length > 40) fail("产品名太长");
  const sellingPoint = String(input.sellingPoint || "").trim();
  if (!sellingPoint) fail("请填写包装上看得见的一个卖点");
  if (sellingPoint.length > 40) fail("卖点写短一点，一条片子只讲一个");
  const durationSec = Number(input.durationSec);
  if (!DESK_DURATIONS.includes(durationSec)) fail("时长只能是 15 秒或 28 秒");
  const requested = String(input.form || "show").trim();
  const form = DESK_FORMS.some((item) => item.id === requested) ? requested : "";
  if (!form) fail("成片只能是只展示，或口播加展示");
  const visibleFacts = String(input.visibleFacts || "").trim().slice(0, 300);
  return { category, name, sellingPoint, durationSec, form, visibleFacts };
}

/** 口播大约每秒 4 到 5 个汉字。只展示的片子不用这条。 */
export function voiceBudget(durationSec) {
  const sec = Number(durationSec);
  if (!DESK_DURATIONS.includes(sec)) return null;
  return { sec, min: sec * 4, max: sec * 5 };
}

function countVoiceChars(text) {
  const matched = String(text || "").match(/[\p{Script=Han}\p{N}]/gu);
  return matched ? matched.length : 0;
}

function shotOrder(desk) {
  const taste = desk.category === "饮品" ? "倒进杯子、液面、气泡或杯壁" : "掰开、断面、入口或掉渣";
  const count = desk.durationSec === 15 ? "4 段" : "6 到 8 段";
  return `按这个顺序写 ${count} 画面，时间要铺满 ${desk.durationSec} 秒：
1. 0–2 秒：撕开、倒出、拉丝、冒气、掉渣或气泡，要看得见。
2. 质感：断面、厚度、颗粒、色泽、液面或杯壁。
3. ${taste}。
4. 手持包装收尾。`;
}

function sharedFacts(desk) {
  return `品类：${desk.category}
产品名：${desk.name}
这一个卖点（包装上看得见）：${desk.sellingPoint}
成片时长：${desk.durationSec} 秒
其他看得见的事实：${desk.visibleFacts || "无"}`;
}

function referenceTail(hasKnowledge) {
  if (!hasKnowledge) return "";
  return ["## 引用", "- 来自知识库：标题", "只用到的才写。标题必须和上面 ### 后面的字一样。没用到就不要写这一段。"].join("\n");
}

function withReferences(messages, knowledge) {
  const known = String(knowledge || "").trim().slice(0, 3600);
  if (!known) return messages;
  const content = [
    messages[1].content,
    `## 知识库\n${known}\n用得上就用。用到了哪一条，引用里写来自知识库和它的标题。`,
    referenceTail(true),
  ].join("\n\n");
  return [messages[0], { ...messages[1], content }];
}

export function buildDeskPlanMessages(input) {
  const desk = normalizeDeskInput(input);
  const messages = desk.form === "voice" ? voiceMessages(desk) : showMessages(desk);
  return withReferences(messages, input?.knowledge);
}

function showMessages(desk) {
  return [
    {
      role: "system",
      content:
        "你为零食和饮品桌拍写一条全程贴在画面上的封面文案，并列出拍摄画面。这条片子没有配音。不要写配音、旁白、念白、对白，也不要写让人读出来的句子。材料里没有的配料、功效、价格、销量不要编。只按指定格式输出。",
    },
    {
      role: "user",
      content: `${sharedFacts(desk)}

${shotOrder(desk)}

画面上从头到尾只显示一条文案，不要给每一段再写脚本。封面主文案 8 到 16 个字，只写这一个卖点，或没买之前白花的那笔钱。不要写人群，不要写人。

输出格式必须是：
## 画面
- 0–2秒 | 画面动作
## 封面
主文案：
为什么：
## 合规
- 一条一个需要核对包装的点；没有就写：包装上的字够用`,
    },
  ];
}

function voiceMessages(desk) {
  const budget = voiceBudget(desk.durationSec);
  return [
    {
      role: "system",
      content:
        "你为零食和饮品桌拍写配音，并列出配音时要拍的画面。配音是念出来的，画面只有桌子、手和产品。不要在画面上再叠短脚本。材料里没有的配料、功效、价格、销量不要编。只按指定格式输出。",
    },
    {
      role: "user",
      content: `${sharedFacts(desk)}

${shotOrder(desk)}

每一段画面写一句配音，连起来是一条完整口播。只数汉字和数字，标点不算。整条配音要落在 ${budget.min} 到 ${budget.max} 个字，大约每秒 4 到 5 个字。不能只在第一段把话说完。不要写人群，不要写人。封面主文案另写 8 到 16 个字，只写这一个卖点。

输出格式必须是：
## 画面
- 0–2秒 | 画面动作 | 这一段配音
## 配音
全文：
## 封面
主文案：
为什么：
## 合规
- 一条一个需要核对包装的点；没有就写：包装上的字够用`,
    },
  ];
}

function section(raw, title) {
  const text = String(raw || "").replace(/\r\n/g, "\n");
  const re = new RegExp(`(?:^|\\n)##\\s*${title}\\s*\\n([\\s\\S]*?)(?=\\n##\\s|$)`);
  return (text.match(re)?.[1] || "").trim();
}

function hanCount(value) {
  const matched = String(value || "").match(/\p{Script=Han}/gu);
  return matched ? matched.length : 0;
}

export function parseDeskPlan(raw, form) {
  const mode = form === "voice" ? "voice" : form === "show" ? "show" : "legacy";
  const text = String(raw || "").trim();
  if (!text) fail("没有生成结果", "BAD_OUTPUT");
  const beats = [];
  for (const line of section(text, "画面").split("\n")) {
    const cleaned = line.replace(/^[-*•]\s*/, "").trim();
    if (!cleaned || !cleaned.includes("|")) continue;
    const parts = cleaned.split("|").map((part) => part.trim());
    const time = parts[0] || "";
    const visual = parts[1] || "";
    const third = parts[2] || "";
    if (!time || !visual) continue;
    if (mode === "legacy" && !third) continue;
    if (mode === "voice" && !third) continue;
    const spoken = mode === "voice" ? third : "";
    const caption = mode === "voice" || mode === "show" ? "" : third;
    beats.push({
      time,
      visual,
      caption,
      captionChars: hanCount(caption),
      spoken,
      spokenChars: countVoiceChars(spoken),
    });
  }
  if (!beats.length) fail(mode === "voice" ? "没有解析出画面和配音" : "没有解析出画面", "BAD_OUTPUT");
  const coverBlock = section(text, "封面");
  const line = coverBlock.match(/主文案\s*[:：]\s*(.+)/)?.[1]?.trim() || "";
  const reason = coverBlock.match(/为什么\s*[:：]\s*(.+)/)?.[1]?.trim() || "";
  if (!line) fail("没有封面主文案", "BAD_OUTPUT");
  const compliance = section(text, "合规")
    .split("\n")
    .map((item) => item.replace(/^[-*•]\s*/, "").trim())
    .filter(Boolean);
  const spokenText =
    mode === "voice"
      ? section(text, "配音").match(/全文\s*[:：]\s*([\s\S]+)/)?.[1]?.trim() ||
        beats.map((beat) => beat.spoken).filter(Boolean).join("")
      : "";
  return {
    form: mode === "legacy" ? "show" : mode,
    beats,
    cover: { line, reason, chars: hanCount(line), persistent: mode !== "voice" },
    voice: mode === "voice" ? summarizeVoice(spokenText, beats) : null,
    compliance,
    citations: parseCitations(text),
  };
}

function summarizeVoice(text, beats) {
  const spoken = String(text || "").trim() || beats.map((beat) => beat.spoken).filter(Boolean).join("");
  const chars = countVoiceChars(spoken);
  const sec = inferDuration(beats);
  const budget = voiceBudget(sec);
  let fit = "ok";
  if (budget && chars < budget.min) fit = "short";
  else if (budget && chars > budget.max) fit = "long";
  return { text: spoken, chars, budget, fit };
}

function inferDuration(beats) {
  const last = String(beats[beats.length - 1]?.time || "");
  const nums = last.match(/\d+/g)?.map(Number) || [];
  const end = nums.length ? Math.max(...nums) : 0;
  if (end > 15) return 28;
  return 15;
}

export async function createDeskPlan({ complete, ...input }) {
  if (typeof complete !== "function") fail("缺少生成函数");
  const desk = normalizeDeskInput(input);
  const messages = buildDeskPlanMessages(input);
  const raw = await complete(messages);
  const plan = parseDeskPlan(raw, desk.form);
  if (desk.form === "voice" && plan.voice) {
    plan.voice.budget = voiceBudget(desk.durationSec);
    const chars = plan.voice.chars;
    plan.voice.fit = chars < plan.voice.budget.min ? "short" : chars > plan.voice.budget.max ? "long" : "ok";
  }
  return { ...plan, form: desk.form, raw: String(raw || "").trim() };
}

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function renderDeskPlanText(plan) {
  const voice = plan?.form === "voice";
  const beats = (plan?.beats || [])
    .map((beat) => (voice ? `${beat.time}｜${beat.visual}｜${beat.spoken}` : `${beat.time}｜${beat.visual}`))
    .join("\n");
  const spoken = voice ? `\n\n配音\n${plan?.voice?.text || ""}` : "";
  const compliance = (plan?.compliance || []).map((item) => `- ${item}`).join("\n");
  const citations = (plan?.citations || []).map((item) => citationLabel(item)).join("\n");
  const cited = citations ? `\n\n引用\n${citations}` : "";
  const coverLabel = voice ? "封面" : "全程文案";
  return `${voice ? "画面和配音" : "画面"}\n${beats}${spoken}\n\n${coverLabel}\n${plan?.cover?.line || ""}\n${plan?.cover?.reason || ""}\n\n合规\n${compliance}${cited}`.trim();
}

export function voiceFitText(voice) {
  if (!voice?.budget) return "";
  const gap = voice.fit === "short" ? "，偏短。" : voice.fit === "long" ? "，偏长。" : "。";
  return `${voice.chars} 个字。${voice.budget.sec} 秒大约要 ${voice.budget.min} 到 ${voice.budget.max} 个字${gap}`;
}

export function renderDeskPlanHtml(plan) {
  const voice = plan?.form === "voice";
  const rows = (plan?.beats || [])
    .map((beat) =>
      voice
        ? `<tr><td>${escapeHtml(beat.time)}</td><td>${escapeHtml(beat.visual)}</td><td><b>${escapeHtml(beat.spoken)}</b></td></tr>`
        : `<tr><td>${escapeHtml(beat.time)}</td><td>${escapeHtml(beat.visual)}</td></tr>`
    )
    .join("");
  const head = voice ? "<th>时间</th><th>画面</th><th>配音</th>" : "<th>时间</th><th>画面</th>";
  const spoken = voice
    ? `<h3>配音</h3><p class="desk-cover">${escapeHtml(plan?.voice?.text || "")}</p><p class="hint">${escapeHtml(voiceFitText(plan?.voice))}</p>`
    : "";
  const notes = (plan?.compliance || []).map((item) => `<li>${escapeHtml(item)}</li>`).join("");
  const citations = (plan?.citations || []).map((item) => `<li>${escapeHtml(citationLabel(item))}</li>`).join("");
  const cited = citations ? `<h3>引用</h3><ul>${citations}</ul>` : "";
  return `<section class="desk-plan">
    <h3>${voice ? "画面和配音" : "画面"}</h3>
    <table class="desk-table"><thead><tr>${head}</tr></thead><tbody>${rows}</tbody></table>
    ${spoken}
    <h3>${voice ? "封面" : "全程文案"}</h3>
    <p class="desk-cover">${escapeHtml(plan?.cover?.line || "")}</p>
    <p class="hint">${escapeHtml(plan?.cover?.reason || "")}</p>
    <h3>合规</h3>
    <ul>${notes}</ul>
    ${cited}
  </section>`;
}
