import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { extractReusableKnowledge } from "../shared/analysis.js";

describe("extractReusableKnowledge", () => {
  it("extracts generic patterns and conclusion from reusable section", () => {
    const analysis = `## 爆款拆解
### 案例事实
- 开头钩子：这杯泡面只要3块
- 中段留人：一直等泡面出锅

### 可复用经验
一句话结论：用具体动作开头，制造即时满足
- 适用条件：同赛道有明确制作过程
- 钩子模板：把结果提前到第1秒，再回到过程
- 留人结构：每8-12秒给一次小结果
- 互动诱饵：让用户猜下一步
- 迁移变量：食材、场景、价格
- 失效边界：没有可视结果的过程不适合
- 可复用规则：开头先给结果，再补过程
`;
    const out = extractReusableKnowledge(analysis);
    assert.equal(out.summary, "用具体动作开头，制造即时满足");
    assert.ok(out.patterns.some((p) => p.startsWith("钩子模板：")));
    assert.ok(out.patterns.some((p) => p.startsWith("失效边界：")));
    assert.ok(!out.patterns.some((p) => p.includes("泡面")));
    assert.ok(!out.patterns.some((p) => p.startsWith("一句话结论")));
  });

  it("falls back to labeled lines when no reusable heading", () => {
    const out = extractReusableKnowledge(`案例事实
钩子模板：结果前置
留人结构：每10秒一个小结果`);
    assert.equal(out.patterns.length, 2);
    assert.equal(out.summary, "钩子模板：结果前置；留人结构：每10秒一个小结果");
  });

  it("returns empty for empty analysis", () => {
    assert.deepEqual(extractReusableKnowledge(""), { summary: "", patterns: [] });
  });
});
