import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { renderMarkdownLite } from "../shared/markdown-lite.js";

describe("renderMarkdownLite", () => {
  it("renders bold and lists", () => {
    const html = renderMarkdownLite("**为什么火：**\n- **钩子极简**\n- 悬念结构清晰");
    assert.match(html, /<h3>为什么火：<\/h3>/);
    assert.match(html, /<ul>/);
    assert.match(html, /<strong>钩子极简<\/strong>/);
    assert.doesNotMatch(html, /\*\*/);
  });

  it("renders hr and escapes html", () => {
    const html = renderMarkdownLite("上文\n---\n<script>x</script>");
    assert.match(html, /<hr \/>/);
    assert.match(html, /&lt;script&gt;/);
  });
});
