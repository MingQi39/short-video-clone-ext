/** 生成脚本、封面和发布信息时必须守住的广告法、平台和食品红线。 */

export const COMPLIANCE_RULE = `合规红线，文案、封面、画面、标题、简介、话题都不要碰：
1. 广告法：不要用最好、第一、顶级、100%、纯天然、零添加、全网最低价这类极限词。没有官方检测报告，不要宣称无防腐剂、无添加剂、无添加。
2. 平台：不要恶意拉踩竞品。不要用医生、厨师、营养师等专业身份做功效背书。不要引导私下交易、加微信或站外导流。
3. 食品：不要宣传可以代替正餐。产地和工艺只写材料里有的，不要编。画面不要出现腐烂、发霉、变质或不洁食材。`;

const CHECKS = [
  { re: /最好|最佳|最优|顶级|极品|100\s*%|百分之百|纯天然|零添加|全网最低价|全网最低|最低价|国家级/, miss: "用了极限词" },
  { re: /第一(?!口|次|句|眼|步|天|遍|下|时间)/, miss: "用了极限词「第一」" },
  { re: /(无|没有|不含|不加|零)(防腐剂|添加剂)|无添加/, miss: "没有官方检测报告，不能宣称无防腐剂、无添加剂或无添加" },
  { re: /拉踩|吊打|秒杀竞品|别家.{0,8}(垃圾|假货|难吃|不行)|其他牌子.{0,8}(垃圾|假货)|竞品.{0,6}(垃圾|假货)/, miss: "恶意拉踩竞品" },
  { re: /医生推荐|医师推荐|护士推荐|营养师推荐|厨师推荐|专家推荐|医院推荐|医生说|厨师说/, miss: "用了医生、厨师等专业身份做功效背书" },
  { re: /加微信|加微|加V|加v|私信我|私下交易|站外导流|站外交易|淘宝搜|拼多多搜/, miss: "引导私下交易或站外导流" },
  { re: /代替正餐|替代正餐|可以当饭吃|不用吃饭|顶一顿正餐|一包顶一顿/, miss: "宣传可以代替正餐" },
  { re: /腐烂|发霉|变质|长毛|不洁|脏兮兮|苍蝇/, miss: "画面或文案出现腐烂、不洁食材" },
];

function stripMarks(value) {
  return String(value || "").replace(/\{\/?黄\}|\{\/?红\}/g, "");
}

export function deskComplianceText(plan = {}) {
  const beats = Array.isArray(plan.beats) ? plan.beats : [];
  return stripMarks([
    plan.cover?.line,
    plan.cover?.reason,
    plan.cover?.hook,
    plan.cover?.hookReason,
    plan.cover?.shot,
    plan.voice?.text || (typeof plan.voice === "string" ? plan.voice : ""),
    plan.postTitle,
    plan.brief,
    plan.topics,
    ...beats.flatMap((beat) => [beat?.visual, beat?.spoken, beat?.caption]),
  ].filter(Boolean).join("\n"));
}

/** 生成结果碰到红线时返回原因，否则返回空字符串。 */
export function deskComplianceMiss(plan = {}) {
  const text = deskComplianceText(plan);
  if (!text.trim()) return "";
  for (const check of CHECKS) {
    const hit = text.match(check.re);
    if (hit) return check.miss + "：「" + hit[0] + "」";
  }
  return "";
}
