/**
 * 零食、饮品桌拍：画面脚本和封面。
 * 只展示时一条文案全程贴着。口播时人在说感受，画面负责证明。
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

function voiceShotOrder(desk) {
  const drink = desk.category === "饮品";
  const open = drink ? "拉开、倒出，或罐口、瓶口冒泡" : "撕开、拉丝或掉渣";
  const taste = drink ? "沿杯壁倒入，液面升起、气泡或杯壁水珠" : "断面、颗粒，或咬下一口";
  const hold = drink ? "手扶这一罐、这一袋或整箱" : "手持这一包";
  const shared = "画面证明配音，配音不要把这一镜的动作再念一遍。不要写人脸、出镜、对镜头说话。手可以入画。";
  if (desk.durationSec === 15) {
    return `写 4 段，时间铺满 15 秒。${shared}
1. 0–2秒：${open}。配音是自己怎么发现的，加上一句好不好喝、好不好吃。
2. 卖点：包装上的字、配料或产地停够看清。配音说自己还会不会再买。
3. 味道：${taste}。配音说闻起来、入口、像在吃什么。
4. 收尾：${hold}。配音叫没喝过的人试一次。`;
  }
  return `写 6 到 8 段，时间铺满 28 秒。${shared}
1. 0–2秒：${open}。配音是自己怎么发现的，加上一句好不好喝、好不好吃。
2. 产品在手里转一下，或整箱、整包露出来。配音说自己会不会继续买。
3. 产地或做法：包装上相应的字停清楚。配音把这件事说进味道里。
4. 配料或数量：配料表或规格停清楚。只说材料里有的。
5. 味道：${taste}。配音说气味和入口。
6. 再近一点看液面、断面、挂壁或果肉感。配音用一个比喻把味道说完。
7. 收尾：${hold}。材料里有价格或活动才说抓紧，没有就收到再买一份。`;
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
        "你为零食和饮品桌拍写配音，并列出这句话在说的时候该拍什么。配音是喝过或吃过的人在跟朋友安利，用「我」，口语可以松一点。不要写成镜头说明。配音必须留下「！」和「～」，这是录音时的重音和拖音，不要省成只剩句号。画面只有桌子、手和产品，不要露脸。不要在画面上再叠短脚本。材料里没有的配料、功效、价格、销量、活动不要编。只按指定格式输出。",
    },
    {
      role: "user",
      content: `${sharedFacts(desk)}

${voiceShotOrder(desk)}

每一段写这一镜里接着说的那句，连起来是一条口播，不要四句各讲各的。只数汉字和数字，标点不算。整条配音要落在 ${budget.min} 到 ${budget.max} 个字，大约每秒 4 到 5 个字。不能只在第一段把话说完。

标点是给配音看的，必须写进每一段配音和全文，不要生成完再删掉。「！」是加重、上扬，用在发现和叫人试。「～」是拖一下、语气软下来，用在还会买和味道说完的地方。逗号、句号照常用。一条里「！」和「～」都要出现。不要写成没有标点的一长串，也不要每一句都用句号收死。封面不要加这些符号。

配音顺序就这一条：先发现有多好喝或多好吃，再说自己还会不会买，再把产地、做法、配料嵌进嘴里的感觉，最后叫人试。15 秒收成这四拍。28 秒只把产地、配料和活动展开，还是这一条，不要改成报步骤。

不要写「如果你是某类人」。不要报幕，这些说法都不要出现：拉环一开、气泡先冒出来、包装上写着、镜头停在、冰块打底、搅一搅、并排展示。可以说「好喝得离谱」「像生啃到果肉」「没喝过的先试试」。回购可以说。涨价、羊毛、尝鲜价、冲销量，只有材料里写了才说。不要用「最、第一、保证、头一个」。

不好的配音：拉环一开，气泡先冒出来。包装上写着配料很干净。倒进杯子，搅一搅更顺口。
要的配音：天！这个我居然现在才喝到，好喝得离谱！不涨价我还回购～倒出来就是水果本身的味道，入口清爽，像直接啃到果肉～没喝过的先试一袋！
句式可以学，事实换成上面这个产品。材料里没有的价格和功效，不要借这个句式编出来。

封面主文案另写 8 到 16 个字，只写这一个卖点。不写人群，不写人。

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
