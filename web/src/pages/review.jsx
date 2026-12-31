import { useEffect, useMemo, useRef, useState } from "react";
import { askConfirm } from "../confirm.jsx";
import { scriptFromCaptionFile, snapshotPayload } from "../../../shared/experience.js";
import {
  mergePostLessons,
  normalizeReviewRecord,
  upsertComparison,
  upsertPostReview,
} from "../../../shared/post-review.js";
import { findDeskPlanReview, publishedDeskPlans, resolveDeskPlanReviewId } from "../../../shared/desk-plan.js";
import { displayTopics } from "../../../shared/exemplars.js";
import { applyDecision, attachReviewToLoop, findLoopItemByName, loopPlanMatches, normalizeLoopItems, suggestDecision, upsertLoopItem } from "../../../shared/loop.js";
import { usePasteImages } from "../paste-image.js";

function fileToDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(new Error("读图失败"));
    reader.readAsDataURL(file);
  });
}

async function readImages(fileList, max = 4) {
  const files = Array.from(fileList || []).slice(0, max);
  const out = [];
  for (const file of files) {
    if (!file?.type?.startsWith("image/")) continue;
    out.push(await fileToDataUrl(file));
  }
  return out;
}

export function ReviewPage({ client, session, snapshot, setSnapshot, whenSnapshot, notify, planId: requestedPlanId, reviewId, onOpen }) {
  const payload = snapshot?.payload && typeof snapshot.payload === "object" ? snapshot.payload : {};
  const planId = resolveDeskPlanReviewId(payload.deskPlans, requestedPlanId);
  const plans = publishedDeskPlans(payload.deskPlans);
  const reviews = Array.isArray(payload.postReviews) ? payload.postReviews : [];
  const comparisons = Array.isArray(payload.postComparisons) ? payload.postComparisons : [];
  const existing = reviewId
    ? reviews.find((item) => item.id === reviewId)
    : planId
      ? findDeskPlanReview(reviews, payload.deskPlans, planId)
      : null;
  const allPlans = Array.isArray(payload.deskPlans) ? payload.deskPlans : [];
  const linkedId = planId || existing?.planId;
  // 历史版本的 id 是「产品 id:版本 id」，只在已发布列表里找得到。
  const linkedPlan = linkedId
    ? allPlans.find((item) => item.id === linkedId) || plans.find((item) => item.id === linkedId)
    : null;
  const [mode, setMode] = useState(existing?.analysis ? "detail" : existing || planId ? "form" : "list");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const [selectedPlanId, setSelectedPlanId] = useState(planId || existing?.planId || "");
  const [manualScript, setManualScript] = useState(existing?.source === "manual" ? existing.script || "" : "");
  const [useManual, setUseManual] = useState(existing?.source === "manual" || (!plans.length && !linkedPlan));
  const [pasting, setPasting] = useState(false);
  const [pasteDraft, setPasteDraft] = useState("");
  const [category, setCategory] = useState(existing?.category || linkedPlan?.category || "零食");
  const [postTitle, setPostTitle] = useState(existing?.postTitle || linkedPlan?.postTitle || "");
  const [brief, setBrief] = useState(existing?.brief || linkedPlan?.brief || "");
  const [topics, setTopics] = useState(displayTopics(existing?.topics || linkedPlan?.topics || ""));
  const [coverImages, setCoverImages] = useState(existing?.coverImages || []);
  const [workImages, setWorkImages] = useState(existing?.workImages || []);
  const [dealImages, setDealImages] = useState(existing?.dealImages || []);
  const [keyframeImages, setKeyframeImages] = useState(existing?.keyframeImages || []);
  const [compareIds, setCompareIds] = useState([]);
  const [openCompare, setOpenCompare] = useState("");
  const viewKey = [reviewId, planId, existing?.id || ""].join("|");
  useEffect(() => {
    setMode(existing?.analysis ? "detail" : existing || planId ? "form" : "list");
    setSelectedPlanId(planId || existing?.planId || "");
    setManualScript(existing?.source === "manual" ? existing.script || "" : "");
    setUseManual(existing?.source === "manual" || (!plans.length && !linkedPlan));
    setCategory(existing?.category || linkedPlan?.category || "零食");
    setPostTitle(existing?.postTitle || linkedPlan?.postTitle || "");
    setBrief(existing?.brief || linkedPlan?.brief || "");
    setTopics(displayTopics(existing?.topics || linkedPlan?.topics || ""));
    setCoverImages(existing?.coverImages || []);
    setWorkImages(existing?.workImages || []);
    setDealImages(existing?.dealImages || []);
    setKeyframeImages(existing?.keyframeImages || []);
    setPasting(false);
    setNote("");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [viewKey]);

  const selectedPlan = useMemo(() => plans.find((item) => item.id === selectedPlanId) || linkedPlan || null, [plans, selectedPlanId, linkedPlan]);

  async function addPastedShots(files) {
    const slots = {
      cover: [coverImages, setCoverImages, 2],
      work: [workImages, setWorkImages, 4],
      deal: [dealImages, setDealImages, 4],
      keyframe: [keyframeImages, setKeyframeImages, 4],
    };
    const focused = document.activeElement?.closest?.("[data-shot-slot]")?.getAttribute("data-shot-slot");
    const slot = focused && slots[focused]
      ? focused
      : (!workImages.length ? "work" : !dealImages.length ? "deal" : !keyframeImages.length ? "keyframe" : "cover");
    const [current, setCurrent, max] = slots[slot];
    const room = max - current.length;
    if (room <= 0) return;
    const added = await readImages(files, room);
    if (!added.length) return;
    setCurrent([...current, ...added].slice(0, max));
  }

  usePasteImages(addPastedShots, mode === "form" && !pasting);

  async function saveSnapshot(patch) {
    let snap = snapshot || (await whenSnapshot?.());
    for (let attempt = 0; attempt < 2; attempt++) {
      const base = snap?.payload && typeof snap.payload === "object" ? snap.payload : {};
      const nextPayload = snapshotPayload(base, patch);
      try {
        const saved = await client.request("/v1/snapshot", { method: "PUT", token: session.current.accessToken, body: { revision: snap?.revision, payload: nextPayload } });
        setSnapshot?.({ revision: saved.revision, updatedAt: saved.updatedAt, payload: nextPayload });
        return nextPayload;
      } catch (error) {
        if (attempt > 0 || error.status !== 409) throw error;
        const data = await client.request("/v1/snapshot", { token: session.current.accessToken });
        snap = { revision: data.revision, updatedAt: data.updatedAt, payload: data.payload || {} };
      }
    }
  }

  function buildRecord(extra = {}) {
    const script = useManual
      ? scriptFromCaptionFile(manualScript)
      : selectedPlan?.voice?.text || (selectedPlan?.beats || []).map((beat) => beat.spoken || beat.caption || "").join("") || existing?.script || "";
    return normalizeReviewRecord({
      id: existing?.id,
      planId: useManual ? "" : selectedPlan?.id || "",
      source: useManual ? "manual" : "plan",
      category: useManual ? category : selectedPlan?.category || category,
      productName: selectedPlan?.name || existing?.productName || "",
      script,
      beats: useManual ? [] : selectedPlan?.beats || existing?.beats || [],
      postTitle, brief, topics, coverImages, workImages, dealImages, keyframeImages,
      ...extra,
    }, { previous: existing || undefined });
  }

  async function saveOnly() {
    if (busy) return; setBusy(true); setNote("正在保存…");
    try {
      const record = buildRecord();
      await saveSnapshot({ postReviews: upsertPostReview(reviews, record) });
      setNote("已留下。材料可以以后再补，点分析才会重做。"); notify?.("已保存分析材料"); onOpen?.(record.id);
    } catch (error) { setNote(error.message || "没存上"); } finally { setBusy(false); }
  }

  async function runAnalyze() {
    if (busy) return; setBusy(true); setNote("正在分析…");
    try {
      const draft = buildRecord();
      const data = await client.request("/v1/post-review", { method: "POST", token: session.current.accessToken, body: draft });
      const record = buildRecord({ metrics: data.result.metrics, analysis: data.result.analysis });
      const nextReviews = upsertPostReview(reviews, record);
      const nextLessons = mergePostLessons(payload.postLessons, { category: record.category, avoid: data.result.analysis?.lessons?.avoid, keep: data.result.analysis?.lessons?.keep, reviewId: record.id });
      await saveSnapshot({ postReviews: nextReviews, postLessons: nextLessons, loopItems: attachReviewToLoop(payload.loopItems, record) });
      setNote("分析完成"); notify?.("分析完成"); onOpen?.(record.id); setMode("detail");
    } catch (error) { setNote(error.message || "分析失败"); } finally { setBusy(false); }
  }

  async function runCompare() {
    if (busy) return;
    const picked = reviews.filter((item) => compareIds.includes(item.id));
    if (picked.length < 2) { setNote("至少勾选两条再对比"); return; }
    setBusy(true); setNote("正在对比…");
    try {
      const data = await client.request("/v1/post-compare", { method: "POST", token: session.current.accessToken, body: { category: picked[0]?.category, reviews: picked } });
      const next = upsertComparison(comparisons, { reviewIds: picked.map((entry) => entry.id), category: picked[0]?.category, result: data.result });
      await saveSnapshot({ postComparisons: next });
      setOpenCompare(next[0].id); setMode("compare"); setNote("对比完成"); notify?.("对比完成");
    } catch (error) { setNote(error.message || "对比失败"); } finally { setBusy(false); }
  }

  const pasteBox = useRef(null);

  useEffect(() => {
    if (!pasting) return undefined;
    function onKey(event) {
      if (event.key === "Escape") setPasting(false);
    }
    window.addEventListener("keydown", onKey);
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    document.body.classList.add("sheet-open");
    const desktop = window.matchMedia("(min-width: 900px) and (hover: hover) and (pointer: fine)");
    if (desktop.matches) pasteBox.current?.focus();
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = previous;
      document.body.classList.remove("sheet-open");
    };
  }, [pasting]);

  function acceptPaste() {
    const cleaned = scriptFromCaptionFile(pasteDraft);
    if (cleaned.length < 8) { setNote("贴进来的字幕里没有可用的口播"); return; }
    setManualScript(cleaned);
    setUseManual(true);
    setPasting(false);
    setNote("已填入口播，时间轴已去掉。点「先留下」或「分析」才会保存。");
  }

  const pasteDialog = pasting ? (
    <div className="paste-layer" onClick={() => setPasting(false)}>
      <form
        className="paste-sheet"
        role="dialog"
        aria-label="粘贴脚本"
        onClick={(event) => event.stopPropagation()}
        onSubmit={(event) => { event.preventDefault(); acceptPaste(); }}
      >
        <div className="paste-handle" aria-hidden="true" />
        <header className="paste-head">
          <h2 className="section-title">粘贴脚本</h2>
          <button type="button" className="text-btn" onClick={() => setPasting(false)}>关闭</button>
        </header>
        <p className="hint">把脚本贴进来。时间轴会去掉，只留口播。</p>
        <textarea ref={pasteBox} aria-label="脚本" value={pasteDraft} placeholder="贴在这里" onChange={(event) => setPasteDraft(event.target.value)} />
        <div className="paste-actions">
          <button type="submit" className="primary">确定</button>
          <button type="button" className="secondary" onClick={() => setPasting(false)}>取消</button>
        </div>
      </form>
    </div>
  ) : null;

  async function removeReview(id) {
    if (!(await askConfirm("确定删除这条分析记录？删除后不能恢复。"))) return;
    setBusy(true);
    try { await saveSnapshot({ postReviews: reviews.filter((item) => item.id !== id) }); notify?.("已删除"); setMode("list"); }
    catch (error) { setNote(error.message || "没删掉"); } finally { setBusy(false); }
  }

  if (mode === "list") {
    return (
      <div className="stack">
        {note ? <p className="status">{note}</p> : null}
        <div className="row-actions">
          <button type="button" className="primary" onClick={() => setMode("form")}>新建分析</button>
          <button type="button" className="secondary" disabled={compareIds.length < 2 || busy} onClick={runCompare}>对比勾选的（{compareIds.length}）</button>
        </div>
        {!reviews.length ? <p className="hint">-</p> : null}
        <ul className="plain">
          {reviews.map((item) => (
            <li key={item.id} className="sheet">
              <label>
                <input type="checkbox" checked={compareIds.includes(item.id)} onChange={(event) => setCompareIds((list) => event.target.checked ? [...list, item.id] : list.filter((id) => id !== item.id))} />
                {" "}{item.productName || item.postTitle || "未命名"} · {item.category}
              </label>
              <p className="hint">{item.analysis?.verdict || "已留材料，尚未分析"}</p>
              <button type="button" className="text-btn" onClick={() => onOpen?.(item.id)}>打开</button>
            </li>
          ))}
        </ul>
        {comparisons.length ? (
          <section>
            <h2 className="section-title">对比记录</h2>
            {comparisons.map((item) => (
              <button key={item.id} type="button" className="file-row" onClick={() => { setOpenCompare(item.id); setMode("compare"); }}>对比 {item.reviewIds?.length || 0} 条</button>
            ))}
          </section>
        ) : null}
      </div>
    );
  }

  if (mode === "compare") {
    const item = comparisons.find((entry) => entry.id === openCompare) || comparisons[0];
    return (
      <div className="stack">
        <button type="button" className="text-btn" onClick={() => setMode("list")}>返回列表</button>
        {!item ? <p className="status">这条对比不在了</p> : (
          <article className="sheet">
            {(item.result?.items || []).map((row) => (
              <section key={row.index}><h2 className="section-title">视频{row.index}</h2><p>{row.verdict}</p><ul>{(row.reasons || []).map((line) => <li key={line}>{line}</li>)}</ul></section>
            ))}
            {(item.result?.shared || []).length ? <section><h2 className="section-title">共同启发</h2><ul>{item.result.shared.map((line) => <li key={line}>{line}</li>)}</ul></section> : null}
          </article>
        )}
      </div>
    );
  }

  if (mode === "detail" && existing?.analysis) {
    return (
      <div className="stack">
        <div className="row-actions">
          <button type="button" className="text-btn" onClick={() => setMode("list")}>返回列表</button>
          <button type="button" className="secondary" onClick={() => setMode("form")}>补充材料</button>
          <button type="button" className="text-btn" onClick={() => removeReview(existing.id)}>删除</button>
        </div>
        <article className="sheet">
          <h2 className="section-title">脚本</h2>
          <p className="hint">{existing.source === "manual" ? "手动粘贴的口播" : "已发布脚本的口播"}</p>
          <p className="cover-line" style={{ whiteSpace: "pre-wrap" }}>{existing.script || "无"}</p>
          <p>标题：{existing.postTitle || "无"}</p>
          <p>简介：{existing.brief || "无"}</p>
          <p>话题：{displayTopics(existing.topics) || "无"}</p>
          <h2 className="section-title">结论</h2><p>{existing.analysis.verdict}</p>
          <h2 className="section-title">为什么</h2><ul>{(existing.analysis.reasons || []).map((line) => <li key={line}>{line}</li>)}</ul>
          <h2 className="section-title">下一条怎么改</h2><ul>{(existing.analysis.nextActions || []).map((line) => <li key={line}>{line}</li>)}</ul>
          <h2 className="section-title">数据</h2>
          <p className="hint">成交 {existing.metrics?.dealCount ?? "未识别"} · 播放 {existing.metrics?.playCount ?? "未识别"} · 小黄车 {existing.metrics?.cartOpenCount ?? "未识别"}</p>
        </article>
        <LoopDecision
          item={findLoopItemByName(normalizeLoopItems(payload.loopItems), existing.productName, existing.category) || normalizeLoopItems(payload.loopItems).find((row) => loopPlanMatches(row.planId, existing.planId))}
          metrics={existing.metrics}
          busy={busy}
          onDecide={async (decision) => {
            const items = normalizeLoopItems(payload.loopItems);
            const item = findLoopItemByName(items, existing.productName, existing.category) || items.find((row) => loopPlanMatches(row.planId, existing.planId));
            if (!item) { setNote("这个品还不在候选清单里，先到今日留下它。"); return; }
            const suggested = suggestDecision(existing.metrics || {});
            setBusy(true);
            try {
              await saveSnapshot({ loopItems: upsertLoopItem(items, applyDecision(item, decision, decision === suggested.decision ? suggested.reason : "")) });
              notify?.("已记下这次选择");
              if (decision !== "drop") location.hash = `desk/item/${encodeURIComponent(item.id)}`;
              else location.hash = "today";
            } catch (error) { setNote(error.message || "没保存上"); } finally { setBusy(false); }
          }}
        />
        <button type="button" className="primary" disabled={busy} onClick={runAnalyze}>{busy ? "分析中…" : "用当前材料重新分析"}</button>
        {note ? <p className="status">{note}</p> : null}
      </div>
    );
  }

  return (
    <div className="stack">
      <button type="button" className="text-btn" onClick={() => setMode(existing?.analysis ? "detail" : "list")}>返回</button>
      {note ? <p className="status">{note}</p> : null}
      <form className="sheet" onSubmit={(event) => event.preventDefault()}>
        <h2 className="section-title">发布后分析</h2>
        <p className="hint">各项都可选。先留下也可以，之后再补。补传后不会自动重做，需再点分析。截图也可以直接粘贴，点中某一栏再贴会进那一栏。</p>
        {plans.length && !useManual ? (
          <label className="field">已发布脚本<select value={selectedPlanId} onChange={(event) => setSelectedPlanId(event.target.value)}><option value="">请选择</option>{plans.map((item) => <option key={item.id} value={item.id}>{[item.name, item.cover?.line, item.durationSec ? item.durationSec + "秒" : ""].filter(Boolean).join(" · ")}</option>)}</select></label>
        ) : null}
        <div className="field">
          <span>{plans.length ? "没有对应的已发布脚本时，可以粘贴脚本" : "没有已发布脚本，直接粘贴脚本"}</span>
          <div className="row-actions">
            <button type="button" className="secondary" onClick={() => { setPasteDraft(manualScript); setNote(""); setPasting(true); }}>{manualScript ? "重新粘贴脚本" : "粘贴脚本"}</button>
            {useManual && plans.length ? <button type="button" className="text-btn" onClick={() => setUseManual(false)}>改用已发布脚本</button> : null}
          </div>
        </div>
        {useManual ? (
          <>
            <div className="field">
              <span>品类</span>
              <div className="seg" role="group" aria-label="品类">
                {["零食", "饮品"].map((item) => (
                  <button key={item} type="button" aria-pressed={category === item} onClick={() => setCategory(item)}>{item}</button>
                ))}
              </div>
            </div>
            <div className="field">
              <span>口播（已去掉时间轴）</span>
              {manualScript ? <p className="cover-line" style={{ whiteSpace: "pre-wrap" }}>{manualScript}</p> : <p className="hint">-</p>}
            </div>
          </>
        ) : null}
        <label className="field">标题<input value={postTitle} maxLength={80} onChange={(event) => setPostTitle(event.target.value)} /></label>
        <label className="field">简介<textarea value={brief} rows={3} onChange={(event) => setBrief(event.target.value)} /></label>
        <label className="field">话题<input value={topics} maxLength={200} onChange={(event) => setTopics(event.target.value)} /></label>
        <label className="field upload-field" data-shot-slot="cover" tabIndex={0}>封面截图<input type="file" accept="image/*" onChange={async (event) => { setCoverImages(await readImages(event.target.files, 2)); event.target.value = ""; }} /><span className="hint">{coverImages.length ? "已选 " + coverImages.length + " 张" : "可选"}</span></label>
        <label className="field upload-field" data-shot-slot="work" tabIndex={0}>作品数据截图<input type="file" accept="image/*" multiple onChange={async (event) => { setWorkImages(await readImages(event.target.files, 4)); event.target.value = ""; }} /><span className="hint">{workImages.length ? "已选 " + workImages.length + " 张" : "可选"}</span></label>
        <label className="field upload-field" data-shot-slot="deal" tabIndex={0}>带货成交截图<input type="file" accept="image/*" multiple onChange={async (event) => { setDealImages(await readImages(event.target.files, 4)); event.target.value = ""; }} /><span className="hint">{dealImages.length ? "已选 " + dealImages.length + " 张" : "可选"}</span></label>
        <label className="field upload-field" data-shot-slot="keyframe" tabIndex={0}>关键画面截图<input type="file" accept="image/*" multiple onChange={async (event) => { setKeyframeImages(await readImages(event.target.files, 4)); event.target.value = ""; }} /><span className="hint">{keyframeImages.length ? "已选 " + keyframeImages.length + " 张" : "成片和分镜不一样时可选"}</span></label>
        <div className="row-actions">
          <button type="button" className="secondary" disabled={busy} onClick={saveOnly}>先留下</button>
          <button type="button" className="primary" disabled={busy} onClick={runAnalyze}>{busy ? "分析中…" : "分析"}</button>
        </div>
      </form>
      {pasteDialog}
    </div>
  );
}

function LoopDecision({ item, metrics, busy, onDecide }) {
  if (!item) return null;
  const suggested = suggestDecision(metrics || {});
  return (
    <section className="sheet">
      <h2 className="section-title">复盘三选一</h2>
      <p>{suggested.reason}</p>
      {item.decision ? <p className="hint">已经选过：{item.decision === "amplify" ? "同品放大" : item.decision === "reshoot" ? "换开头再拍" : "放弃"}</p> : null}
      <div className="row-actions">
        <button type="button" className="primary" disabled={busy} onClick={() => onDecide("amplify")}>同品放大</button>
        <button type="button" className="secondary" disabled={busy} onClick={() => onDecide("reshoot")}>换开头再拍</button>
        <button type="button" className="text-btn" disabled={busy} onClick={() => onDecide("drop")}>放弃这个品</button>
      </div>
    </section>
  );
}

