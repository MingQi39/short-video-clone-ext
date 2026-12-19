import { useEffect, useMemo, useState } from "react";
import { snapshotPayload } from "../../../shared/experience.js";
import {
  findReviewForPlan,
  mergePostLessons,
  normalizeReviewRecord,
  upsertComparison,
  upsertPostReview,
} from "../../../shared/post-review.js";
import { publishedDeskPlans } from "../../../shared/desk-plan.js";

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

export function ReviewPage({ client, session, snapshot, setSnapshot, whenSnapshot, notify, planId, reviewId, onOpen }) {
  const payload = snapshot?.payload && typeof snapshot.payload === "object" ? snapshot.payload : {};
  const plans = publishedDeskPlans(payload.deskPlans);
  const reviews = Array.isArray(payload.postReviews) ? payload.postReviews : [];
  const comparisons = Array.isArray(payload.postComparisons) ? payload.postComparisons : [];
  const existing = reviewId
    ? reviews.find((item) => item.id === reviewId)
    : planId
      ? findReviewForPlan(reviews, planId)
      : null;
  const allPlans = Array.isArray(payload.deskPlans) ? payload.deskPlans : [];
  const linkedPlan = existing?.planId
    ? allPlans.find((item) => item.id === existing.planId)
    : planId
      ? allPlans.find((item) => item.id === planId)
      : null;
  const [mode, setMode] = useState(existing?.analysis ? "detail" : existing || planId ? "form" : "list");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const [selectedPlanId, setSelectedPlanId] = useState(planId || existing?.planId || "");
  const [manualScript, setManualScript] = useState(existing?.source === "manual" ? existing.script || "" : "");
  const [useManual, setUseManual] = useState(existing?.source === "manual" || (!plans.length && !linkedPlan));
  const [category, setCategory] = useState(existing?.category || linkedPlan?.category || "零食");
  const [postTitle, setPostTitle] = useState(existing?.postTitle || linkedPlan?.postTitle || "");
  const [brief, setBrief] = useState(existing?.brief || linkedPlan?.brief || "");
  const [topics, setTopics] = useState(existing?.topics || linkedPlan?.topics || "");
  const [coverImages, setCoverImages] = useState(existing?.coverImages || []);
  const [workImages, setWorkImages] = useState(existing?.workImages || []);
  const [dealImages, setDealImages] = useState(existing?.dealImages || []);
  const [keyframeImages, setKeyframeImages] = useState(existing?.keyframeImages || []);
  const [compareIds, setCompareIds] = useState([]);
  const [openCompare, setOpenCompare] = useState("");
  const selectedPlan = useMemo(() => plans.find((item) => item.id === selectedPlanId) || linkedPlan || null, [plans, selectedPlanId, linkedPlan]);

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
      ? manualScript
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
      await saveSnapshot({ postReviews: nextReviews, postLessons: nextLessons });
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

  async function removeReview(id) {
    if (!window.confirm("确定删除这条分析记录？删除后不能恢复。")) return;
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
        {!reviews.length ? <p className="hint">还没有发布后分析。</p> : null}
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
          <h2 className="section-title">结论</h2><p>{existing.analysis.verdict}</p>
          <h2 className="section-title">为什么</h2><ul>{(existing.analysis.reasons || []).map((line) => <li key={line}>{line}</li>)}</ul>
          <h2 className="section-title">下一条怎么改</h2><ul>{(existing.analysis.nextActions || []).map((line) => <li key={line}>{line}</li>)}</ul>
          <h2 className="section-title">数据</h2>
          <p className="hint">成交 {existing.metrics?.dealCount ?? "未识别"} · 播放 {existing.metrics?.playCount ?? "未识别"}</p>
        </article>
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
        <p className="hint">各项都可选。先留下也可以，之后再补。补传后不会自动重做，需再点分析。</p>
        {plans.length && !useManual ? (
          <label className="field">已发布脚本<select value={selectedPlanId} onChange={(event) => setSelectedPlanId(event.target.value)}><option value="">请选择</option>{plans.map((item) => <option key={item.id} value={item.id}>{item.name} · {item.category}</option>)}</select></label>
        ) : null}
        <label className="field"><input type="checkbox" checked={useManual} onChange={(event) => setUseManual(event.target.checked)} /> 没有已发布脚本，手动粘贴口播</label>
        {useManual ? (<><label className="field">品类<select value={category} onChange={(event) => setCategory(event.target.value)}><option value="零食">零食</option><option value="饮品">饮品</option></select></label><label className="field">口播<textarea value={manualScript} rows={6} placeholder="只留口播，不要时间轴" onChange={(event) => setManualScript(event.target.value)} /></label></>) : null}
        <label className="field">标题<input value={postTitle} maxLength={80} onChange={(event) => setPostTitle(event.target.value)} /></label>
        <label className="field">简介<textarea value={brief} rows={3} onChange={(event) => setBrief(event.target.value)} /></label>
        <label className="field">话题<input value={topics} maxLength={200} onChange={(event) => setTopics(event.target.value)} /></label>
        <label className="field">封面截图<input type="file" accept="image/*" onChange={async (event) => { setCoverImages(await readImages(event.target.files, 2)); event.target.value = ""; }} /><span className="hint">{coverImages.length ? "已选 " + coverImages.length + " 张" : "可选"}</span></label>
        <label className="field">作品数据截图<input type="file" accept="image/*" multiple onChange={async (event) => { setWorkImages(await readImages(event.target.files, 4)); event.target.value = ""; }} /><span className="hint">{workImages.length ? "已选 " + workImages.length + " 张" : "可选"}</span></label>
        <label className="field">带货成交截图<input type="file" accept="image/*" multiple onChange={async (event) => { setDealImages(await readImages(event.target.files, 4)); event.target.value = ""; }} /><span className="hint">{dealImages.length ? "已选 " + dealImages.length + " 张" : "可选"}</span></label>
        <label className="field">关键画面截图<input type="file" accept="image/*" multiple onChange={async (event) => { setKeyframeImages(await readImages(event.target.files, 4)); event.target.value = ""; }} /><span className="hint">{keyframeImages.length ? "已选 " + keyframeImages.length + " 张" : "成片和分镜不一样时可选"}</span></label>
        <div className="row-actions">
          <button type="button" className="secondary" disabled={busy} onClick={saveOnly}>先留下</button>
          <button type="button" className="primary" disabled={busy} onClick={runAnalyze}>{busy ? "分析中…" : "分析"}</button>
        </div>
      </form>
    </div>
  );
}

