import { MSG } from "../shared/messages.js";
import { getSettings } from "../shared/settings.js";
import { compressPickImage } from "../shared/pick-image.js";
import {
  PICK_CRITERIA,
  criteriaSelectionLabel,
  renderCriteriaFields,
  renderPickHtml,
} from "../shared/pick-product.js";

const $ = (id) => document.getElementById(id);
const shots = [];

function setStatus(text) {
  $("pick-status").textContent = text;
}

function syncClear() {
  const hasResult = Boolean($("pick-result").innerHTML.trim());
  $("pick-clear").disabled = !shots.length && !hasResult;
}

function renderThumbs() {
  $("pick-thumbs").innerHTML = shots
    .map(
      (shot, index) => `
        <figure class="pick-thumb">
          <img src="${shot.url}" alt="截图 ${index + 1}" />
          <button type="button" data-remove="${index}">去掉</button>
        </figure>`
    )
    .join("");
  syncClear();
}

function clearShots() {
  shots.length = 0;
  renderThumbs();
  $("pick-result").innerHTML = "";
  setStatus("截图和打分已清空。");
  syncClear();
}

async function addFiles(fileList) {
  const files = [...fileList];
  if (!files.length) return;
  const room = 6 - shots.length;
  if (room <= 0) {
    setStatus("一次最多 6 张，先去掉几张再加。");
    return;
  }
  const batch = files.slice(0, room);
  setStatus("正在压缩截图…");
  for (const file of batch) {
    try {
      const url = await compressPickImage(file);
      shots.push({ url });
    } catch (error) {
      setStatus(error.message || "这张图读不了");
    }
  }
  if (files.length > room) setStatus("多出来的图没加上，一次最多 6 张。");
  else if (shots.length) setStatus(`已选 ${shots.length} 张。`);
  renderThumbs();
}

$("pick-files").addEventListener("change", async (ev) => {
  await addFiles(ev.target.files || []);
  ev.target.value = "";
});

$("pick-thumbs").addEventListener("click", (ev) => {
  const button = ev.target.closest("[data-remove]");
  if (!button) return;
  if (!confirm("确定去掉这张图？")) return;
  shots.splice(Number(button.dataset.remove), 1);
  renderThumbs();
  setStatus(shots.length ? `已选 ${shots.length} 张。` : "");
});

$("pick-clear").addEventListener("click", () => {
  if (!shots.length) return;
  if (!confirm("确定清空这些截图和打分？")) return;
  clearShots();
});

$("pick-form").addEventListener("submit", async (ev) => {
  ev.preventDefault();
  if (!shots.length) {
    setStatus("先添加这个品的截图。");
    return;
  }
  const criteria = selectedCriteria();
  if (!criteria.length) {
    setStatus("至少选一条打分标准。");
    $("pick-criteria-fold").open = true;
    return;
  }
  const button = $("pick-submit");
  button.disabled = true;
  $("pick-clear").disabled = true;
  $("pick-result").innerHTML = "";
  setStatus("正在识图。");
  try {
    const res = await chrome.runtime.sendMessage({
      type: MSG.PICK_PRODUCT,
      payload: {
        images: shots.map((shot) => shot.url),
        niche: $("pick-niche").value === "饮品" ? "饮品" : "零食",
        criteria,
      },
    });
    if (!res?.ok) throw new Error(res?.error || "选品失败");
    $("pick-result").innerHTML = renderPickHtml(res.result);
    setStatus(res.result?.status === "incomplete" ? "信息不够，先别打分。" : "打分完成。");
  } catch (error) {
    setStatus(error.message || "选品失败");
  } finally {
    button.disabled = false;
    syncClear();
  }
});

function selectedCriteria() {
  return [...document.querySelectorAll("#pick-criteria input:checked")].map((input) => input.value);
}

function syncCriteriaSummary(selected = selectedCriteria()) {
  $("pick-criteria-summary").textContent = criteriaSelectionLabel(selected);
}

function rememberCriteria() {
  const selected = selectedCriteria();
  chrome.storage.local.set({ pickCriteria: selected });
  syncCriteriaSummary(selected);
  return selected;
}

function paintCriteria(selected) {
  $("pick-criteria").innerHTML = renderCriteriaFields(selected);
  syncCriteriaSummary(
    Array.isArray(selected) ? selected : PICK_CRITERIA.map((item) => item.id)
  );
}

$("pick-criteria").addEventListener("change", rememberCriteria);
$("pick-criteria-all").addEventListener("click", () => {
  paintCriteria(PICK_CRITERIA.map((item) => item.id));
  rememberCriteria();
});
$("pick-criteria-none").addEventListener("click", () => {
  paintCriteria([]);
  rememberCriteria();
});
$("pick-criteria-save").addEventListener("click", () => {
  const selected = rememberCriteria();
  if (!selected.length) {
    setStatus("至少选一条打分标准。");
    $("pick-criteria-fold").open = true;
    return;
  }
  $("pick-criteria-fold").open = false;
  setStatus("打分标准已保存。");
});

const settings = await getSettings();
$("pick-niche").value = settings.defaultNiche === "饮品" ? "饮品" : "零食";
const stored = await chrome.storage.local.get("pickCriteria");
paintCriteria(Array.isArray(stored.pickCriteria) ? stored.pickCriteria : undefined);
