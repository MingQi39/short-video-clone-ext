import { useEffect, useRef, useState } from "react";
import { askConfirm } from "../confirm.jsx";
import { applyDeskPartRegeneration, applyDeskPlanRegeneration, deskPlanReviewTargetId, deskPlanVersionAsPlan, deskPlanVersionLabel, deskPlanVersions, findDeskPlan, mergeDeskPlansByProduct, preferredDeskPlanOpenVersionId, productNameKey, publishFieldsAfterRegeneration, isDeskPlanPublished, removeCurrentDeskPlanVersion, removeDeskPlanVersion, reviseDeskPlanCopy, reviseDeskPlanCover, setDeskPlanVersionPublished, trimDeskPlans, voiceFitParts, voiceMarkupParts, writingRequestChecked, writingRequestMiss } from "../../../shared/desk-plan.js";
import { citationLabel } from "../../../shared/knowledge.js";
import { snapshotPayload } from "../../../shared/experience.js";
import { displayTopics } from "../../../shared/exemplars.js";
import { deskFieldsFromItem, findLoopItem, markLoopPlan, markLoopPublished, normalizeLoopItems, pickPassed, readyToShoot, sampleReady } from "../../../shared/loop.js";
import { persistSnapshotPatch } from "../persist.js";

export function DeskPage({ client, session, payload, snapshot, setSnapshot, notify, whenSnapshot, onOpen, draftRef, loopItemId = "" }) {
  const settings = payload.settings || {};
  // 打开脚本详情时这一页会被卸掉，返回时用离开前记下的表单内容恢复。
  const saved = draftRef?.current || null;
  const [category, setCategory] = useState(saved ? saved.category : settings.defaultNiche === "饮品" ? "饮品" : "零食");
  const [duration, setDuration] = useState(saved ? saved.duration : Number(settings.defaultDurationSec) === 15 ? "15" : "28");
  const defaultsApplied = useRef(Boolean(saved));

  useEffect(() => {
    if (defaultsApplied.current || !payload.settings) return;
    defaultsApplied.current = true;
    setCategory(payload.settings.defaultNiche === "饮品" ? "饮品" : "零食");
    setDuration(Number(payload.settings.defaultDurationSec) === 15 ? "15" : "28");
  }, [payload.settings]);
  const [form, setForm] = useState(saved ? saved.form : "show");
  const [name, setName] = useState(saved ? saved.name : "");
  const [sellingPoint, setSellingPoint] = useState(saved ? saved.sellingPoint : "");
  const [visibleFacts, setVisibleFacts] = useState(saved ? saved.visibleFacts : "");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [customShots, setCustomShots] = useState(saved ? saved.customShots : false);
  const [shots, setShots] = useState(saved ? saved.shots : []);
  const [rewriteOpen, setRewriteOpen] = useState(saved ? Boolean(saved.rewriteOpen) : false);
  const [sourceScript, setSourceScript] = useState(saved ? saved.sourceScript || "" : "");
  const loopItem = loopItemId ? findLoopItem(payload.loopItems, loopItemId) : null;

  useEffect(() => {
    if (!loopItem || saved) return;
    const fields = deskFieldsFromItem(loopItem);
    setCategory(fields.category);
    setName(fields.name);
    if (fields.sellingPoint) setSellingPoint(fields.sellingPoint);
    if (fields.visibleFacts) setVisibleFacts(fields.visibleFacts);
  }, [loopItemId]);

  const latestDraft = useRef(null);
  latestDraft.current = { category, duration, form, name, sellingPoint, visibleFacts, customShots, shots, rewriteOpen, sourceScript };
  useEffect(() => {
    if (!draftRef) return undefined;
    return () => {
      draftRef.current = latestDraft.current;
    };
  }, [draftRef]);

  const plans = mergeDeskPlansByProduct(payload.deskPlans);

  async function submit(event, rewrite = false) {
    event.preventDefault();
    const script = sourceScript.trim();
    if (rewrite && !script) {
      setRewriteOpen(true);
      setNote("先把要改写的脚本贴进来");
      return;
    }
    if (loopItem && !pickPassed(loopItem)) {
      setNote("先给这个品打分，结论是可以带，再写脚本。");
      return;
    }
    if (loopItem && !sampleReady(loopItem)) {
      setNote("先在今日里完成申样自测：申到样、货对板、自己吃过。");
      return;
    }
    setBusy(true);
    setNote(rewrite ? "正在按这条脚本改写…" : "正在生成…");
    try {
      const shotList = customShots ? shots.map((item) => item.text.trim()).filter(Boolean) : [];
      if (customShots && !shotList.length) {
        setNote("先写下每一镜拍了什么，或关掉自定义分镜");
        setBusy(false);
        return;
      }
      const loopFields = loopItem ? deskFieldsFromItem(loopItem) : null;
      const body = {
        category,
        durationSec: form === "voice" ? Number(duration) : 15,
        form,
        name: name.trim(),
        sellingPoint: sellingPoint.trim(),
        visibleFacts: visibleFacts.trim(),
        shots: shotList,
        sourceScript: rewrite ? script : "",
        extraPrompt: loopFields?.extraPrompt || "",
      };
      const data = await client.request("/v1/desk-plan", { method: "POST", token: session.current.accessToken, body });
      const generated = {
        ...body,
        form: data.result.form === "voice" || data.result.form === "show" ? data.result.form : body.form,
        beats: data.result.beats,
        cover: data.result.cover,
        voice: data.result.voice,
        postTitle: data.result.postTitle || "",
        brief: data.result.brief || "",
        topics: data.result.topics || "",
        compliance: data.result.compliance,
        citations: data.result.citations,
      };
      const sameProduct = plans.find((item) => productNameKey(item.name) === productNameKey(body.name));
      const nextPlan = sameProduct
        ? applyDeskPlanRegeneration(sameProduct, generated)
        : { id: crypto.randomUUID(), savedAt: new Date().toISOString(), ...generated };
      await persistDeskPlan({ client, session, snapshot, payload, plans, whenSnapshot, setSnapshot, plan: nextPlan });
      if (loopItem) {
        const latest = (await whenSnapshot?.()) || snapshot;
        const latestItems = normalizeLoopItems(latest?.payload?.loopItems || payload.loopItems);
        await persistSnapshotPatch({
          client,
          session,
          snapshot: latest,
          whenSnapshot,
          setSnapshot,
          patch: { loopItems: markLoopPlan(latestItems, { itemId: loopItem.id, planId: nextPlan.id, productName: nextPlan.name, category: nextPlan.category }) },
        });
      }
      setNote("");
      notify?.("已生成");
      onOpen?.(nextPlan.id);
    } catch (error) {
      setNote(error.message || "生成失败");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="desk-page">
      <div className="desk-top-actions">
        <button type="button" className="secondary" onClick={() => { location.hash = "reviews"; }}>发布后分析</button>
      </div>
      {loopItem ? <p className="hint">来自候选「{loopItem.name}」。{readyToShoot(loopItem) ? "选品和申样都过了，可以写脚本。" : !pickPassed(loopItem) ? "还没通过选品，先回今日打分。" : "还没完成申样自测，先回今日勾完三步。"}</p> : null}
      <div className="desk-split">
        <form className="sheet desk-sheet" onSubmit={(event) => submit(event, rewriteOpen)}>
          {note ? <p className="status">{note}</p> : null}
          <BriefFields
            prefix="desk"
            form={form}
            setForm={setForm}
            category={category}
            setCategory={setCategory}
            duration={duration}
            setDuration={setDuration}
            name={name}
            setName={setName}
            sellingPoint={sellingPoint}
            setSellingPoint={setSellingPoint}
            visibleFacts={visibleFacts}
            setVisibleFacts={setVisibleFacts}
            customShots={customShots}
            setCustomShots={setCustomShots}
            shots={shots}
            setShots={setShots}
          />
          {rewriteOpen ? (
            <label className="field desk-rewrite">
              要改写的脚本
              <textarea
                value={sourceScript}
                maxLength={2000}
                placeholder="把要改写的文案贴在这里。会先看它怎么开头、怎么讲卖点、怎么收尾，再用新的说法重写。"
                onChange={(event) => setSourceScript(event.target.value)}
              />
            </label>
          ) : null}
          <div className="desk-generate-actions">
            <button className="primary" disabled={busy}>
              {busy
                ? (rewriteOpen ? "正在改写…" : "正在生成…")
                : rewriteOpen
                  ? "按这条脚本改写"
                  : form === "voice" ? "生成配音、脚本和封面" : "生成展示文案和封面"}
            </button>
            <button
              type="button"
              className={rewriteOpen ? "secondary is-on" : "secondary"}
              aria-pressed={rewriteOpen}
              title={rewriteOpen ? "再点关闭改写" : "打开改写"}
              disabled={busy}
              onClick={() => { setRewriteOpen((open) => !open); setNote(""); }}
            >
              改写
            </button>
          </div>
        </form>
        <aside className="desk-history" aria-label="历史记录">
          <header className="history-head">
            <b>历史记录</b>
          </header>
          {plans.length ? plans.map((item) => (
            <div className="plan-row-wrap" key={item.id}>
              <button type="button" className="plan-row" onClick={() => onOpen?.(item.id)}>
                <strong>{item.name || "未命名"}</strong>
                <span className="hint">{productHistoryHint(item)}</span>
              </button>
              {deskPlanReviewTargetId(item) ? (
                <button type="button" className="secondary" onClick={() => { location.hash = "analyze-plan/" + item.id; }}>发布后分析</button>
              ) : null}
            </div>
          )) : <p className="file-empty">-</p>}
        </aside>
      </div>
    </div>
  );
}

function blankShot() {
  return { id: crypto.randomUUID(), text: "" };
}

function briefFromPlan(plan) {
  const shots = (Array.isArray(plan?.shots) ? plan.shots : [])
    .map((item) => String(item?.text ?? item ?? "").trim())
    .filter(Boolean)
    .map((text) => ({ id: crypto.randomUUID(), text }));
  return {
    form: plan?.form === "voice" ? "voice" : "show",
    category: plan?.category === "饮品" ? "饮品" : "零食",
    duration: String(plan?.durationSec || 15),
    name: String(plan?.name || ""),
    sellingPoint: String(plan?.sellingPoint || ""),
    visibleFacts: String(plan?.visibleFacts || ""),
    customShots: shots.length > 0,
    shots,
    extraPrompt: "",
  };
}

function sameShotTexts(next, previous) {
  const left = shotTexts(next, true);
  const right = shotTexts(previous, true);
  return left.length === right.length && left.every((item, index) => item === right[index]);
}

function shotTexts(shots, custom) {
  if (!custom) return [];
  return (Array.isArray(shots) ? shots : []).map((item) => String(item?.text ?? item ?? "").trim()).filter(Boolean);
}

function BriefFields({
  prefix,
  form,
  setForm,
  category,
  setCategory,
  duration,
  setDuration,
  name,
  setName,
  sellingPoint,
  setSellingPoint,
  visibleFacts,
  setVisibleFacts,
  customShots,
  setCustomShots,
  shots,
  setShots,
  extraPrompt,
  setExtraPrompt,
  nameRequired = true,
}) {
  return (
    <div className="brief-fields">
      <div className="brief-setup">
        <div className="field">
          <span>成片</span>
          <div className="duration">
            <label className="radio">
              <input type="radio" name={`${prefix}-form`} checked={form === "show"} onChange={() => setForm("show")} />
              只展示
            </label>
            <label className="radio">
              <input type="radio" name={`${prefix}-form`} checked={form === "voice"} onChange={() => setForm("voice")} />
              口播+展示
            </label>
          </div>
        </div>
        <div className="field">
          <span>品类</span>
          <div className="seg" role="group" aria-label="品类">
            {["零食", "饮品"].map((item) => (
              <button key={item} type="button" aria-pressed={category === item} onClick={() => setCategory(item)}>{item}</button>
            ))}
          </div>
        </div>
        {form === "voice" ? (
          <div className="field">
            <span>时长</span>
            <div className="duration">
              {[15, 28].map((sec) => (
                <label className="radio" key={sec}>
                  <input
                    type="radio"
                    name={`${prefix}-duration`}
                    checked={Number(duration) === sec}
                    onChange={() => setDuration(String(sec))}
                  />
                  {sec} 秒
                </label>
              ))}
              <input
                className="seconds"
                inputMode="numeric"
                aria-label="时长秒数"
                value={duration}
                onChange={(event) => setDuration(event.target.value.replace(/\D/g, "").slice(0, 3))}
              />
              <span className="hint">秒</span>
            </div>
          </div>
        ) : null}
      </div>
      <label className="field">
        产品名
        <input value={name} maxLength={40} required={nameRequired} onChange={(event) => setName(event.target.value)} />
      </label>
      <label className="field">
        这一个卖点
        <textarea
          value={sellingPoint}
          maxLength={300}
          required={nameRequired}
          onChange={(event) => setSellingPoint(event.target.value.replace(/\n/g, ""))}
        />
      </label>
      <label className="field">
        其他看得见的事实
        <textarea value={visibleFacts} onChange={(event) => setVisibleFacts(event.target.value)} />
      </label>
      <label className="switch">
        <span>自定义分镜</span>
        <input
          type="checkbox"
          checked={customShots}
          onChange={(event) => {
            const on = event.target.checked;
            setCustomShots(on);
            if (on && !shots.length) setShots([blankShot()]);
          }}
        />
      </label>
      {customShots ? (
        <div className="shot-list">
          <p className="hint">按拍摄顺序写每一镜拍了什么。口播会跟着这些镜头写，不把动作念出来。只展示则按这些镜头写画面。</p>
          {shots.map((shot, index) => (
            <div className="shot-row" key={shot.id}>
              <span>镜头 {index + 1}</span>
              <input
                aria-label={`镜头 ${index + 1}`}
                value={shot.text}
                maxLength={80}
                placeholder="这一镜拍了什么"
                onChange={(event) => setShots((list) => list.map((item) => item.id === shot.id ? { ...item, text: event.target.value } : item))}
              />
              <button type="button" className="text-btn" onClick={async () => { if (!(await askConfirm("确定删除镜头 " + (index + 1) + "？删除后不能恢复。"))) return; setShots((list) => list.filter((item) => item.id !== shot.id)); }}>删除</button>
            </div>
          ))}
          {shots.length < 12 ? (
            <button type="button" className="text-btn" onClick={() => setShots((list) => [...list, blankShot()])}>添加分镜</button>
          ) : null}
        </div>
      ) : null}
      {setExtraPrompt ? (
        <label className="field">
          这次要改的
          <textarea
            value={extraPrompt}
            maxLength={500}
            placeholder="比如：开头不要说天，味道再短一点。成片、卖点、时长、分镜改了，就按改过的重写。"
            onChange={(event) => setExtraPrompt(event.target.value)}
          />
        </label>
      ) : null}
    </div>
  );
}

function historyTime(iso) {
  const date = new Date(iso || "");
  if (Number.isNaN(date.getTime())) return "";
  const hour = String(date.getHours()).padStart(2, "0");
  const minute = String(date.getMinutes()).padStart(2, "0");
  return `${date.getMonth() + 1}月${date.getDate()}日 ${hour}:${minute}`;
}

export function PlanPage({ plan, client, session, payload, snapshot, setSnapshot, notify, whenSnapshot }) {
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const [brief, setBrief] = useState(() => briefFromPlan(plan));
  const [versionsOpen, setVersionsOpen] = useState(false);
  const [republishOpen, setRepublishOpen] = useState(false);
  const [viewVersionId, setViewVersionId] = useState(() => preferredDeskPlanOpenVersionId(plan));
  const [regenMark, setRegenMark] = useState("");
  const [rewriteOpen, setRewriteOpen] = useState(false);
  const [sourceScript, setSourceScript] = useState("");
  const versions = deskPlanVersions(plan);
  const viewVersion = versions.find((item) => String(item.id) === String(viewVersionId)) || null;
  const shown = viewVersion ? versionAsPage(plan, viewVersion) : plan;
  const versionIndex = viewVersion ? versions.findIndex((item) => String(item.id) === String(viewVersion.id)) : -1;
  const olderVersion = versionIndex < 0 ? versions[0] : versions[versionIndex + 1];
  const newerVersion = versionIndex > 0 ? versions[versionIndex - 1] : null;
  const briefKey = `${plan?.id || ""}:${viewVersionId}:${shown?.savedAt || ""}`;
  useEffect(() => {
    setBrief(briefFromPlan(shown));
  }, [briefKey]);
  useEffect(() => {
    setVersionsOpen(false);
    setRepublishOpen(false);
    setViewVersionId(preferredDeskPlanOpenVersionId(plan));
    setRewriteOpen(false);
    setSourceScript("");
  }, [plan?.id]);
  useEffect(() => {
    if (!versionsOpen && !republishOpen) return undefined;
    function onKey(event) {
      if (event.key !== "Escape") return;
      setVersionsOpen(false);
      setRepublishOpen(false);
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [versionsOpen, republishOpen]);
  if (!plan) return <p className="status">这版不在了</p>;

  async function regenerate(fromVersion = null) {
    if (busy) return;
    setBusy(true);
    const fromHistory = Boolean(fromVersion && typeof fromVersion === "object" && fromVersion.id);
    const base = fromHistory ? fromVersion : plan;
    const nextForm = brief.form === "voice" ? "voice" : "show";
    const durationSec = nextForm === "voice" ? Number(brief.duration) : 15;
    const shotList = shotTexts(brief.shots, brief.customShots);
    if (!brief.name.trim() || !brief.sellingPoint.trim()) {
      setNote("产品名和卖点都要填");
      setBusy(false);
      return;
    }
    if (nextForm === "voice" && (!Number.isInteger(durationSec) || durationSec < 5 || durationSec > 60)) {
      setNote("时长请填 5 到 60 秒");
      setBusy(false);
      return;
    }
    if (brief.customShots && !shotList.length) {
      setNote("先写下每一镜拍了什么，或关掉自定义分镜");
      setBusy(false);
      return;
    }
    const revision = brief.extraPrompt.trim();
    const script = sourceScript.trim();
    if (rewriteOpen && !script) {
      setNote("先把要改写的脚本贴进来");
      setBusy(false);
      return;
    }
    const briefChanged = nextForm !== ((base.form === "voice") ? "voice" : "show")
      || brief.category !== (base.category === "饮品" ? "饮品" : "零食")
      || durationSec !== Number(base.durationSec)
      || brief.name.trim() !== String(base.name || "").trim()
      || brief.sellingPoint.trim() !== String(base.sellingPoint || "").trim()
      || brief.visibleFacts.trim() !== String(base.visibleFacts || "").trim()
      || !sameShotTexts(shotList, base.shots);
    setNote("");
    try {
      const body = {
        category: brief.category,
        durationSec,
        form: nextForm,
        name: brief.name.trim(),
        sellingPoint: brief.sellingPoint.trim(),
        visibleFacts: brief.visibleFacts.trim(),
        shots: shotList,
        extraPrompt: revision,
        sourceScript: rewriteOpen ? script : "",
        previousVoice: rewriteOpen || briefChanged || nextForm !== "voice" ? "" : String(base.voice?.text || "").trim(),
      };
      // 成片、卖点、时长或分镜改了，就按新的来写，不再守着旧稿。
      // 看历史版本时，拿那一版当底稿。当前这一版如果写了「这次要改的」，也拿现在这一版当底稿，按要求改，不整条重写。
      // 按贴来的脚本改写时，也不拿旧稿当底。
      const editCurrent = Boolean(revision) && !briefChanged && !rewriteOpen;
      const basePayload = !briefChanged && !rewriteOpen && (fromHistory || editCurrent)
        ? {
            basedOnVersion: true,
            previousPlan: {
              form: base.form,
              beats: Array.isArray(base.beats) ? base.beats : [],
              voice: base.voice || null,
              cover: base.cover || null,
              postTitle: base.postTitle || "",
              brief: base.brief || "",
              topics: base.topics || "",
              compliance: Array.isArray(base.compliance) ? base.compliance : [],
            },
          }
        : {};
      const data = await client.request("/v1/desk-plan", {
        method: "POST",
        token: session.current.accessToken,
        body: { ...body, ...basePayload, force: true },
      });
      const at = new Date().toISOString();
      const nextPlan = applyDeskPlanRegeneration(plan, {
        ...body,
        form: data.result.form === "voice" || data.result.form === "show" ? data.result.form : body.form,
        extraPrompt: "",
        beats: data.result.beats,
        cover: data.result.cover,
        voice: data.result.voice,
        ...publishFieldsAfterRegeneration(data.result, base),
        compliance: data.result.compliance,
        citations: data.result.citations,
      }, at);
      await persistDeskPlan({
        client,
        session,
        snapshot,
        payload,
        plans: Array.isArray(payload?.deskPlans) ? payload.deskPlans : [],
        whenSnapshot,
        setSnapshot,
        plan: nextPlan,
      });
      setVersionsOpen(false);
      setRepublishOpen(false);
      setViewVersionId("");
      setNote("");
      setBrief((current) => ({ ...current, extraPrompt: "" }));
      setRewriteOpen(false);
      setSourceScript("");
      const before = String(base.voice?.text || "").trim();
      const after = String(data.result.voice?.text || "").trim();
      const same = before && after && before === after;
      setRegenMark(same ? "刚刚重新生成过，配音和上一版一样。" : "刚刚重新生成过，下面是新的这一版。旧版留在生成历史里。");
    } catch (error) {
      setNote(error.message || "重新生成失败");
    } finally {
      setBusy(false);
    }
  }

  async function regeneratePart(kind, extraPrompt) {
    if (busy) return;
    const viewed = viewVersion ? versionAsPage(plan, viewVersion) : plan;
    const latestName = String(plan?.name || viewed.name || "").trim();
    const base = latestName ? { ...viewed, name: latestName } : viewed;
    setBusy(true);
    setNote("");
    try {
      const path = kind === "cover" ? "/v1/desk-cover" : "/v1/desk-publish";
      const data = await client.request(path, {
        method: "POST",
        token: session.current.accessToken,
        body: { plan: base, extraPrompt: String(extraPrompt || "").trim(), force: true },
      });
      // 只重生成封面或发布信息时，直接改正在看的这一版，不另存新版本。
      await persistDeskPart({
        client,
        session,
        snapshot,
        payload,
        whenSnapshot,
        setSnapshot,
        id: plan.id,
        change: { versionId: viewVersion ? viewVersion.id : "", savedAt: plan.savedAt || "", kind, result: data.result || {} },
      });
      setVersionsOpen(false);
      setRepublishOpen(false);
      setRegenMark(kind === "cover" ? "刚刚重新生成了这一版的封面。" : "刚刚重新生成了这一版的发布信息。");
    } catch (error) {
      setNote(error.message || (kind === "cover" ? "封面重新生成失败" : "发布信息重新生成失败"));
      throw error;
    } finally {
      setBusy(false);
    }
  }

  async function publishVersion(version) {
    if (busy || !version) return;
    setBusy(true);
    try {
      await persistDeskPlanPublished({
        client,
        session,
        snapshot,
        payload,
        whenSnapshot,
        setSnapshot,
        id: plan.id,
        versionId: version.id || "",
        published: version.published !== true,
      });
      notify?.(version.published ? "已取消这一版的已发布" : "这一版已标为已发布");
    } catch (error) {
      setNote(error.message || "没保存上");
    } finally {
      setBusy(false);
    }
  }

  async function deleteCurrent() {
    if (busy) return;
    if (!(await askConfirm("确定删除这一版？删除后不能恢复。"))) return;
    setBusy(true);
    try {
      const { plan: nextPlan, removed } = removeCurrentDeskPlanVersion(plan);
      if (!removed) throw new Error("这版已经不在了");
      if (!nextPlan) {
        await persistDeskPlanRemoval({ client, session, snapshot, payload, whenSnapshot, setSnapshot, id: plan.id });
        location.hash = "desk";
        notify?.("已删除这个产品的最后一版");
        return;
      }
      await persistDeskPlan({
        client,
        session,
        snapshot,
        payload,
        plans: Array.isArray(payload?.deskPlans) ? payload.deskPlans : [],
        whenSnapshot,
        setSnapshot,
        plan: nextPlan,
      });
      setRegenMark("");
      notify?.("已删除这一版");
    } catch (error) {
      setNote(error.message || "没删掉");
    } finally {
      setBusy(false);
    }
  }

  async function deleteVersion(version) {
    if (busy || !version) return;
    if (!(await askConfirm("确定删除这一版？删除后不能恢复。"))) return;
    setBusy(true);
    try {
      const { plan: nextPlan, found } = removeDeskPlanVersion(plan, version.id);
      if (!found) throw new Error("这版历史已经不在了");
      await persistDeskPlan({
        client,
        session,
        snapshot,
        payload,
        plans: Array.isArray(payload?.deskPlans) ? payload.deskPlans : [],
        whenSnapshot,
        setSnapshot,
        plan: nextPlan,
      });
      if (String(viewVersionId) === String(version.id)) setViewVersionId("");
      notify?.("已删除这一版");
    } catch (error) {
      setNote(error.message || "没删掉");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <article className="plan-page">
        <div className="plan-bar">
          <div className="plan-facts">
            <span className="plan-tag">{shown.category || "未分品类"}</span>
            <span className="plan-tag">{shown.form === "voice" ? "口播+展示" : "只展示"}</span>
            {shown.form === "voice" && shown.durationSec ? <span className="plan-tag">{shown.durationSec} 秒</span> : null}
            {shown.savedAt ? <span className="plan-tag">{historyTime(shown.savedAt)}</span> : null}
          </div>
          <div className="plan-bar-actions">
            <div className="plan-bar-group">
              <button type="button" className="plan-btn" disabled={busy} onClick={() => { setRepublishOpen(false); setVersionsOpen(true); }}>
                {versions.length ? `历史 ${versions.length + 1} 版` : "历史"}
              </button>
              {versions.length ? (
                <>
                  <button type="button" className="plan-btn" disabled={busy || !olderVersion} onClick={() => { setRegenMark(""); setViewVersionId(olderVersion.id); }}>上一条</button>
                  <button type="button" className="plan-btn" disabled={busy || !viewVersion} onClick={() => { setRegenMark(""); setViewVersionId(newerVersion ? newerVersion.id : ""); }}>下一条</button>
                </>
              ) : null}
            </div>
            <PublishButton
              plan={shown}
              versionId={viewVersion ? viewVersion.id : ""}
              client={client}
              session={session}
              payload={payload}
              snapshot={snapshot}
              setSnapshot={setSnapshot}
              whenSnapshot={whenSnapshot}
              notify={notify}
            />
            <button type="button" className="plan-btn" disabled={busy} onClick={() => copyPlan(shown, notify)}>复制</button>
            <button type="button" className="plan-btn is-danger" disabled={busy} onClick={viewVersion ? () => deleteVersion(viewVersion) : deleteCurrent}>删除</button>
            <button type="button" className="plan-go" disabled={busy} onClick={() => { setVersionsOpen(false); setRepublishOpen(true); }}>再发一版</button>
          </div>
        </div>
        <div className="plan-split">
          <div className="plan-main">
            {regenMark ? <p className="regen-result">{regenMark}</p> : null}
            {writingRequestChecked(shown) && writingRequestMiss(shown, shown.form === "voice" ? shown.voice?.text : shown.cover?.line) ? (
              <p className="regen-result is-miss">这版没有按你写的要求：{writingRequestMiss(shown, shown.form === "voice" ? shown.voice?.text : shown.cover?.line)}</p>
            ) : null}
            {writingRequestChecked(shown) && !writingRequestMiss(shown, shown.form === "voice" ? shown.voice?.text : shown.cover?.line) ? (
              <p className="regen-result">这版按你写的要求生成。</p>
            ) : null}
            <PlanBody
              plan={shown}
              versionId={viewVersion ? viewVersion.id : ""}
              client={client}
              session={session}
              payload={payload}
              snapshot={snapshot}
              setSnapshot={setSnapshot}
              whenSnapshot={whenSnapshot}
              notify={notify}
              busy={busy}
              onRegenCover={(extraPrompt) => regeneratePart("cover", extraPrompt)}
            />
            <section className="revise-box">
              <h2 className="section-title">这次要改的</h2>
              <p className="hint">写在这里的话只用这一次，生成后就清空。再点是按正在看的这一版重新生成。成片、卖点、时长、分镜要换，用右上角的再发一版。要按别的脚本改，点改写。</p>
              <textarea
                value={brief.extraPrompt}
                maxLength={500}
                placeholder="比如：开头不要说天，第一句短一点，价格放在第二句。"
                onChange={(event) => setBrief((current) => ({ ...current, extraPrompt: event.target.value }))}
              />
              {rewriteOpen ? (
                <label className="field desk-rewrite">
                  要改写的脚本
                  <textarea
                    value={sourceScript}
                    maxLength={2000}
                    placeholder="把要改写的文案贴在这里。会先看它怎么开头、怎么讲卖点、怎么收尾，再用新的说法重写。"
                    onChange={(event) => setSourceScript(event.target.value)}
                  />
                </label>
              ) : null}
              {!republishOpen && note ? <p className="status">{note}</p> : null}
              <div className="revise-actions">
                <button type="button" className="primary" disabled={busy} aria-busy={busy} onClick={() => regenerate(viewVersion)}>
                  {busy ? <><span className="btn-spin" aria-hidden="true" />{rewriteOpen ? "改写中" : "生成中"}</> : rewriteOpen ? "按这条脚本改写" : "生成"}
                </button>
                <button
                  type="button"
                  className={rewriteOpen ? "secondary is-on" : "secondary"}
                  aria-pressed={rewriteOpen}
                  title={rewriteOpen ? "再点关闭改写" : "打开改写"}
                  disabled={busy}
                  onClick={() => { setRewriteOpen((open) => !open); setNote(""); }}
                >
                  改写
                </button>
              </div>
            </section>
          </div>
          <aside className="plan-side">
            <PublishMetaEditor
              plan={shown}
              versionId={viewVersion ? viewVersion.id : ""}
              client={client}
              session={session}
              payload={payload}
              snapshot={snapshot}
              setSnapshot={setSnapshot}
              whenSnapshot={whenSnapshot}
              notify={notify}
              busy={busy}
              onRegen={(extraPrompt) => regeneratePart("publish", extraPrompt)}
            />
          </aside>
        </div>
      </article>
      {republishOpen ? (
        <div className="history-layer" onClick={() => setRepublishOpen(false)}>
          <aside className="history-drawer republish-drawer" role="dialog" aria-label="再发一版" onClick={(event) => event.stopPropagation()}>
            <header className="history-head">
              <b>再发一版</b>
              <button type="button" className="text-btn" onClick={() => setRepublishOpen(false)}>关闭</button>
            </header>
            {note ? <p className="status">{note}</p> : null}
            <BriefFields
              prefix="republish"
              form={brief.form}
              setForm={(form) => setBrief((current) => ({ ...current, form }))}
              category={brief.category}
              setCategory={(category) => setBrief((current) => ({ ...current, category }))}
              duration={brief.duration}
              setDuration={(duration) => setBrief((current) => ({ ...current, duration }))}
              name={brief.name}
              setName={(name) => setBrief((current) => ({ ...current, name }))}
              sellingPoint={brief.sellingPoint}
              setSellingPoint={(sellingPoint) => setBrief((current) => ({ ...current, sellingPoint }))}
              visibleFacts={brief.visibleFacts}
              setVisibleFacts={(visibleFacts) => setBrief((current) => ({ ...current, visibleFacts }))}
              customShots={brief.customShots}
              setCustomShots={(customShots) => setBrief((current) => ({ ...current, customShots }))}
              shots={brief.shots}
              setShots={(shots) => setBrief((current) => ({ ...current, shots: typeof shots === "function" ? shots(current.shots) : shots }))}
              extraPrompt={brief.extraPrompt}
              setExtraPrompt={(extraPrompt) => setBrief((current) => ({ ...current, extraPrompt }))}
              nameRequired={false}
            />
            <div className="drawer-foot">
              <button type="button" className="primary" disabled={busy} onClick={() => regenerate(viewVersion)}>
                {busy ? "正在重新生成…" : "按这些再生成一版"}
              </button>
            </div>
          </aside>
        </div>
      ) : null}
      {versionsOpen ? (
        <div className="history-layer" onClick={() => setVersionsOpen(false)}>
          <aside className="history-drawer" role="dialog" aria-label="生成历史版本" onClick={(event) => event.stopPropagation()}>
            <header className="history-head">
              <b>生成历史版本</b>
              <button type="button" className="text-btn" onClick={() => setVersionsOpen(false)}>关闭</button>
            </header>
            <section className="plan-versions">
              <p className="hint">点某一版，就在这个方案页里看。不会再生成一条。不满意的可以删除。</p>
              <ul className="version-list">
                {[{ id: "", savedAt: plan.savedAt, published: plan.published === true, root: true, source: plan }, ...versions.map((item) => ({ id: item.id, savedAt: item.savedAt, published: item.published === true, root: false, source: item }))].map((item) => {
                  const viewing = item.root ? !viewVersion : String(viewVersionId) === String(item.id);
                  return (
                    <li key={item.id || "latest"} className={viewing ? "version-item is-current" : "version-item"}>
                      <button
                        type="button"
                        className="version-row"
                        disabled={busy}
                        onClick={() => { setViewVersionId(item.root ? "" : item.id); setVersionsOpen(false); }}
                      >
                        <strong>{historyTime(item.savedAt) || "未知时间"}</strong>
                        <span className="hint">{deskPlanVersionLabel(item.source)}</span>
                      </button>
                      <div className="version-actions">
                        <button type="button" className={item.published ? "secondary is-published" : "secondary"} aria-pressed={item.published} disabled={busy} title={item.published ? "再点取消已发布" : "标为已发布"} onClick={() => publishVersion(item)}>
                          {item.published ? "已发布" : "标为已发布"}
                        </button>
                        <button type="button" className="text-btn" disabled={busy} onClick={() => (item.root ? deleteCurrent() : deleteVersion(item.source))}>删除</button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            </section>
          </aside>
        </div>
      ) : null}
    </>
  );
}

function VoiceMarkup({ text }) {
  return voiceMarkupParts(text).map((part, index) => (
    part.color
      ? <span key={index} className={part.color === "红" ? "sub-red" : "sub-yellow"}>{part.text}</span>
      : <span key={index}>{part.text}</span>
  ));
}

function versionAsPage(plan, version) {
  return {
    ...deskPlanVersionAsPlan(plan, version),
    id: plan.id,
    savedAt: version.savedAt || plan.savedAt,
    published: version.published === true,
    ...(version.publishedAt ? { publishedAt: version.publishedAt } : {}),
  };
}

function PlanBody({ plan, versionId = "", client, session, payload, snapshot, setSnapshot, whenSnapshot, notify, busy = false, onRegenCover }) {
  const voice = plan.form === "voice";
  const captions = !voice && (plan.beats || []).some((beat) => beat.caption);
  return (
    <>
      {plan.shots?.length ? (
        <section className="plan-block">
          <h2 className="section-title">分镜</h2>
          <ol className="plain">
            {plan.shots.map((text, index) => <li key={`${index}-${text}`}>{text}</li>)}
          </ol>
        </section>
      ) : null}
      <details className="fold" key={plan.savedAt || "beats"}>
        <summary>
          <span className="fold-title">{voice ? "画面和配音" : "画面"}</span>
          <span className="fold-meta">{(plan.beats || []).length ? `${plan.beats.length} 段` : ""}</span>
        </summary>
        <div className="fold-body">
        <div className="plan-table-wrap">
        <table className="table">
          <thead>
            <tr>
              <th>时间</th>
              <th>画面</th>
              {voice ? <th>配音</th> : null}
              {captions ? <th>脚本</th> : null}
            </tr>
          </thead>
          <tbody>
            {(plan.beats || []).map((beat) => (
              <tr key={`${beat.time}-${beat.visual}`}>
                <td className="time">{beat.time}</td>
                <td>{beat.visual}</td>
                {voice ? <td><b><VoiceMarkup text={beat.spoken} /></b></td> : null}
                {captions ? <td><b>{beat.caption}</b></td> : null}
              </tr>
            ))}
          </tbody>
        </table>
        </div>
        </div>
      </details>
      <CoverEditor
        plan={plan}
        versionId={versionId}
        client={client}
        session={session}
        payload={payload}
        snapshot={snapshot}
        setSnapshot={setSnapshot}
        whenSnapshot={whenSnapshot}
        notify={notify}
        busy={busy}
        onRegen={onRegenCover}
      />
      {voice ? (
        <ScriptCopyEditor
          plan={plan}
          versionId={versionId}
          client={client}
          session={session}
          payload={payload}
          snapshot={snapshot}
          setSnapshot={setSnapshot}
          whenSnapshot={whenSnapshot}
          notify={notify}
        />
      ) : null}
      {voice ? null : (
        <>
          <ScriptCopyEditor
            plan={plan}
            versionId={versionId}
            client={client}
            session={session}
            payload={payload}
            snapshot={snapshot}
            setSnapshot={setSnapshot}
            whenSnapshot={whenSnapshot}
            notify={notify}
          />
          {(plan.compliance || []).length ? (
            <ul className="plan-notes">{plan.compliance.map((item) => <li key={item}>{item}</li>)}</ul>
          ) : null}
          {(plan.citations || []).length ? (
            <ul className="plan-notes">
              {plan.citations.map((item) => <li key={`${item.source}-${item.title}`}>{citationLabel(item)}</li>)}
            </ul>
          ) : null}
        </>
      )}
    </>
  );
}

function ScriptCopyEditor({ plan, versionId = "", client, session, payload, snapshot, setSnapshot, whenSnapshot, notify }) {
  const voice = plan?.form === "voice";
  const savedText = voice ? String(plan?.voice?.text || "") : String(plan?.cover?.line || "");
  const [draft, setDraft] = useState(savedText);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const [editing, setEditing] = useState(false);
  useEffect(() => {
    setDraft(savedText);
    setEditing(false);
    setNote("");
  }, [plan?.id, versionId, savedText]);
  async function save(event) {
    event.preventDefault();
    if (busy) return;
    const nextText = draft.trim();
    if (!nextText) {
      setNote(voice ? "配音全文不能空" : "全程文案不能空");
      return;
    }
    setBusy(true);
    setNote("");
    try {
      let current = snapshot || (await whenSnapshot?.());
      for (let attempt = 0; attempt < 2; attempt++) {
        const base = current?.payload && typeof current.payload === "object" ? current.payload : payload;
        const existing = mergeDeskPlansByProduct(base?.deskPlans);
        const currentPlan = findDeskPlan(existing, plan.id);
        if (!currentPlan) throw new Error("这条脚本已经不在历史记录里");
        const revised = reviseDeskPlanCopy(currentPlan, versionId, nextText);
        if (!revised.found) throw new Error("这一版已经不在了");
        const nextPlans = existing.map((item) => (String(item.id) === String(currentPlan.id) ? revised.plan : item));
        const nextPayload = snapshotPayload(base, { deskPlans: nextPlans });
        try {
          const saved = await client.request("/v1/snapshot", { method: "PUT", token: session.current.accessToken, body: { revision: current?.revision, payload: nextPayload } });
          setSnapshot({ revision: saved.revision, updatedAt: saved.updatedAt, payload: nextPayload });
          setEditing(false);
          notify?.(voice ? "已保存配音全文" : "已保存全程文案");
          return;
        } catch (error) {
          if (attempt > 0 || error.status !== 409) throw error;
          const data = await client.request("/v1/snapshot", { token: session.current.accessToken });
          current = { revision: data.revision, updatedAt: data.updatedAt, payload: data.payload || {} };
        }
      }
    } catch (error) {
      setNote(error.message || "没存上");
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="plan-block plan-script">
      <div className="pub-head">
        <h2 className="section-title">{voice ? "配音全文" : "全程文案"}</h2>
        <button type="button" className="text-btn" disabled={busy} onClick={() => { setDraft(savedText); setNote(""); setEditing((open) => !open); }}>{editing ? "收起" : "编辑"}</button>
      </div>
      {editing ? (
        <form className="sheet copy-edit" onSubmit={save}>
          <textarea
            value={draft}
            maxLength={voice ? 1200 : 500}
            rows={voice ? 8 : 4}
            onChange={(event) => setDraft(event.target.value)}
          />
          {voice ? <p className="hint">颜色标记可以留着，保存后仍按原来的颜色显示。这次只改配音全文，不会重新生成。</p> : <p className="hint">这次只改这一版，不会重新生成。</p>}
          {note ? <p className="status">{note}</p> : null}
          <button type="submit" className="secondary" disabled={busy}>{busy ? "保存中…" : "保存"}</button>
        </form>
      ) : voice ? (
        <>
          <p className="script-read"><VoiceMarkup text={plan.voice?.text} /></p>
          <p className="hint">黄字、红字是字幕要换的颜色，没标颜色的是白字。{voiceFitParts(plan.voice).map((part, index) => part.warn ? <strong key={index} className="fit-gap">{part.text}</strong> : <span key={index}>{part.text}</span>)}</p>
        </>
      ) : (
        <>
          <p className="cover-title show-copy">{plan.cover?.line}</p>
        </>
      )}
    </section>
  );
}

function PartRegenBox({ label, placeholder, busy, disabled, onRegen, triggerRef }) {
  const [extraPrompt, setExtraPrompt] = useState("");
  const [note, setNote] = useState("");
  useEffect(() => {
    setExtraPrompt("");
    setNote("");
  }, [label]);
  async function regen() {
    if (busy || disabled) return;
    setNote("");
    try {
      await onRegen?.(extraPrompt);
      setExtraPrompt("");
    } catch (error) {
      setNote(error.message || "重新生成失败");
    }
  }
  // 标题栏上的按钮也走这里，下面写了要求就一起带上。
  if (triggerRef) triggerRef.current = regen;
  return (
    <div className="part-revise">
      <label className="field">
        这次要改的
        <textarea
          value={extraPrompt}
          maxLength={500}
          placeholder={placeholder}
          disabled={busy || disabled}
          onChange={(event) => setExtraPrompt(event.target.value)}
        />
      </label>
      <p className="hint">写在这里的话只用这一次。不写也可以直接重新生成{label}。结果直接替换这一版的{label}，其它内容不动。</p>
      {note ? <p className="status">{note}</p> : null}
      <button type="button" className="secondary" disabled={busy || disabled} onClick={regen}>
        {busy ? "正在重新生成…" : "重新生成" + label}
      </button>
    </div>
  );
}

function CoverEditor({ plan, versionId = "", client, session, payload, snapshot, setSnapshot, whenSnapshot, notify, busy = false, onRegen }) {
  const savedHook = String(plan?.cover?.hook || "");
  const savedShot = String(plan?.cover?.shot || "");
  const [hook, setHook] = useState(savedHook);
  const [shot, setShot] = useState(savedShot);
  const [saving, setSaving] = useState(false);
  const [note, setNote] = useState("");
  const [editing, setEditing] = useState(false);
  const [regenerating, setRegenerating] = useState(false);
  const regenRef = useRef(null);
  async function regen(extraPrompt) {
    setRegenerating(true);
    try {
      await onRegen?.(extraPrompt);
      setEditing(false);
    } finally {
      setRegenerating(false);
    }
  }
  useEffect(() => {
    setHook(savedHook);
    setShot(savedShot);
    setEditing(false);
    setNote("");
  }, [plan?.id, versionId, savedHook, savedShot]);
  async function save(event) {
    event.preventDefault();
    if (saving || busy) return;
    const nextHook = hook.trim();
    const nextShot = shot.trim();
    if (!nextHook || !nextShot) {
      setNote("封面大字和画面都要填");
      return;
    }
    setSaving(true);
    setNote("");
    try {
      let current = snapshot || (await whenSnapshot?.());
      for (let attempt = 0; attempt < 2; attempt++) {
        const base = current?.payload && typeof current.payload === "object" ? current.payload : payload;
        const existing = mergeDeskPlansByProduct(base?.deskPlans);
        const currentPlan = findDeskPlan(existing, plan.id);
        if (!currentPlan) throw new Error("这条脚本已经不在历史记录里");
        const revised = reviseDeskPlanCover(currentPlan, versionId, { hook: nextHook, shot: nextShot });
        if (!revised.found) throw new Error("这一版已经不在了");
        const nextPlans = existing.map((item) => (String(item.id) === String(currentPlan.id) ? revised.plan : item));
        const nextPayload = snapshotPayload(base, { deskPlans: nextPlans });
        try {
          const saved = await client.request("/v1/snapshot", { method: "PUT", token: session.current.accessToken, body: { revision: current?.revision, payload: nextPayload } });
          setSnapshot({ revision: saved.revision, updatedAt: saved.updatedAt, payload: nextPayload });
          setEditing(false);
          notify?.("已保存封面");
          return;
        } catch (error) {
          if (attempt > 0 || error.status !== 409) throw error;
          const data = await client.request("/v1/snapshot", { token: session.current.accessToken });
          current = { revision: data.revision, updatedAt: data.updatedAt, payload: data.payload || {} };
        }
      }
    } catch (error) {
      setNote(error.message || "没存上");
    } finally {
      setSaving(false);
    }
  }
  return (
    <section className="plan-block plan-cover">
      <div className="pub-head">
        <h2 className="section-title">封面</h2>
        <div className="pub-head-actions">
          <CopyIconButton text={[savedHook, savedShot].filter(Boolean).join("\n")} label="封面" notify={notify} />
          <button type="button" className="text-btn" title="只重新生成封面，其它内容不动" disabled={busy || saving || regenerating} onClick={() => regenRef.current?.()}>{regenerating ? "生成中…" : "重新生成"}</button>
          <button type="button" className="text-btn" disabled={busy || saving} onClick={() => { setHook(savedHook); setShot(savedShot); setNote(""); setEditing((open) => !open); }}>{editing ? "收起" : "编辑"}</button>
        </div>
      </div>
      {editing ? (
        <form className="sheet copy-edit" onSubmit={save}>
          <label className="field">大字<input value={hook} maxLength={40} onChange={(event) => setHook(event.target.value)} /></label>
          <label className="field">画面<textarea value={shot} maxLength={300} rows={3} onChange={(event) => setShot(event.target.value)} /></label>
          <p className="hint">这次只改这一版的封面，不会重新生成。</p>
          {note ? <p className="status">{note}</p> : null}
          <button type="submit" className="secondary" disabled={saving || busy}>{saving ? "保存中…" : "保存"}</button>
        </form>
      ) : (
        <>
          {savedHook ? <p className="cover-title">{savedHook}</p> : <p className="hint">还没有封面大字</p>}
          {savedShot ? <p className="cover-shot">{savedShot}</p> : <p className="hint">还没有封面画面</p>}
          <p className="hint">按这句大字和这个画面去拍封面。食物占满，包装只做背书，人手入镜，颜色偏暖偏亮。</p>
        </>
      )}
      <PartRegenBox
        label="封面"
        placeholder="比如：大字改成办公室解馋，不要写追剧。"
        busy={busy}
        disabled={saving}
        onRegen={regen}
        triggerRef={regenRef}
      />
    </section>
  );
}

function CopyIconButton({ text, label, notify }) {
  const value = String(text || "").trim();
  async function copy(event) {
    event.preventDefault();
    event.stopPropagation();
    if (!value) {
      notify?.("还没有可复制的" + label);
      return;
    }
    try {
      await navigator.clipboard.writeText(value);
      notify?.("已复制" + label);
    } catch {
      notify?.("没复制上");
    }
  }
  return (
    <button type="button" className="pub-copy" aria-label={"复制" + label} title={"复制" + label} onClick={copy}>
      <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
        <rect x="9" y="9" width="11" height="11" rx="2" />
        <path d="M5 15V5a2 2 0 0 1 2-2h10" />
      </svg>
    </button>
  );
}

function PublishMetaEditor({ plan, versionId = "", client, session, payload, snapshot, setSnapshot, whenSnapshot, notify, busy: pageBusy = false, onRegen }) {
  const [postTitle, setPostTitle] = useState(String(plan?.postTitle || ""));
  const [brief, setBrief] = useState(String(plan?.brief || ""));
  const [topics, setTopics] = useState(displayTopics(plan?.topics));
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const [editing, setEditing] = useState(false);
  useEffect(() => {
    setPostTitle(String(plan?.postTitle || ""));
    setBrief(String(plan?.brief || ""));
    setTopics(displayTopics(plan?.topics));
    setEditing(false);
  }, [plan?.id, versionId, plan?.postTitle, plan?.brief, plan?.topics]);
  async function save(event) {
    event.preventDefault();
    if (busy || pageBusy) return;
    setBusy(true);
    setNote("");
    try {
      let current = snapshot || (await whenSnapshot?.());
      for (let attempt = 0; attempt < 2; attempt++) {
        const base = current?.payload && typeof current.payload === "object" ? current.payload : payload;
        const existing = mergeDeskPlansByProduct(base?.deskPlans);
        if (!findDeskPlan(existing, plan.id)) throw new Error("这条脚本已经不在历史记录里");
        const fields = { postTitle: postTitle.trim().slice(0, 80), brief: brief.trim().slice(0, 500), topics: topics.trim().slice(0, 200) };
        const nextPlans = existing.map((item) => {
          if (String(item.id) !== String(plan.id)) return item;
          if (!versionId) return { ...item, ...fields };
          return {
            ...item,
            versions: (Array.isArray(item.versions) ? item.versions : []).map((version) => (
              String(version.id) === String(versionId) ? { ...version, ...fields } : version
            )),
          };
        });
        const nextPayload = snapshotPayload(base, { deskPlans: nextPlans });
        try {
          const saved = await client.request("/v1/snapshot", { method: "PUT", token: session.current.accessToken, body: { revision: current?.revision, payload: nextPayload } });
          setSnapshot({ revision: saved.revision, updatedAt: saved.updatedAt, payload: nextPayload });
          setNote("");
          setEditing(false);
          notify?.("已保存标题、简介、话题");
          return;
        } catch (error) {
          if (attempt > 0 || error.status !== 409) throw error;
          const data = await client.request("/v1/snapshot", { token: session.current.accessToken });
          current = { revision: data.revision, updatedAt: data.updatedAt, payload: data.payload || {} };
        }
      }
    } catch (error) {
      setNote(error.message || "没存上");
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="pub-card">
      <div className="pub-head">
        <h2 className="section-title">发布信息</h2>
        <button type="button" className="text-btn" disabled={busy || pageBusy} onClick={() => setEditing((open) => !open)}>{editing ? "收起" : "编辑"}</button>
      </div>
      {editing ? (
        <form className="sheet" onSubmit={save}>
          <label className="field"><span className="pub-label">标题<CopyIconButton text={postTitle} label="标题" notify={notify} /></span><input value={postTitle} maxLength={80} placeholder="选填" onChange={(event) => setPostTitle(event.target.value)} /></label>
          <label className="field"><span className="pub-label">简介<CopyIconButton text={brief} label="简介" notify={notify} /></span><textarea value={brief} rows={3} placeholder="选填" onChange={(event) => setBrief(event.target.value)} /></label>
          <label className="field"><span className="pub-label">话题<CopyIconButton text={topics} label="话题" notify={notify} /></span><input value={topics} maxLength={200} placeholder="选填，多个用空格分开" onChange={(event) => setTopics(event.target.value)} /></label>
          {note ? <p className="status">{note}</p> : null}
          <button type="submit" className="secondary" disabled={busy || pageBusy}>{busy ? "保存中…" : "保存"}</button>
        </form>
      ) : (
        <dl className="pub-read">
          <div><dt><span className="pub-label">标题<CopyIconButton text={postTitle} label="标题" notify={notify} /></span></dt><dd>{postTitle || "-"}</dd></div>
          <div><dt><span className="pub-label">简介<CopyIconButton text={brief} label="简介" notify={notify} /></span></dt><dd>{brief || "-"}</dd></div>
          <div><dt><span className="pub-label">话题<CopyIconButton text={topics} label="话题" notify={notify} /></span></dt><dd>{topics || "-"}</dd></div>
        </dl>
      )}
      <PartRegenBox
        label="发布信息"
        placeholder="比如：标题不要写掉渣，改成追剧场景。"
        busy={pageBusy}
        disabled={busy}
        onRegen={async (extraPrompt) => {
          await onRegen?.(extraPrompt);
          setEditing(false);
        }}
      />
    </section>
  );
}

function PublishButton({ plan, versionId = "", client, session, payload, snapshot, setSnapshot, whenSnapshot, notify }) {
  const [busy, setBusy] = useState(false);
  const published = isDeskPlanPublished(plan);
  async function toggle(event) {
    event.stopPropagation();
    if (busy) return;
    setBusy(true);
    try {
      await persistDeskPlanPublished({
        client,
        session,
        snapshot,
        payload,
        whenSnapshot,
        setSnapshot,
        id: plan.id,
        versionId,
        published: !published,
      });
      notify?.(published ? "已取消已发布" : "已标为已发布");
    } catch (error) {
      notify?.(error.message || "没保存上");
    } finally {
      setBusy(false);
    }
  }
  return (
    <button
      type="button"
      className={published ? "publish-btn is-published" : "publish-btn"}
      aria-pressed={published}
      disabled={busy}
      title={published ? "取消已发布" : "标为已发布"}
      onClick={toggle}
    >
      {busy ? "保存中…" : published ? "已发布" : "标为已发布"}
    </button>
  );
}

async function persistDeskPlanPublished({ client, session, snapshot, payload, whenSnapshot, setSnapshot, id, versionId = "", published }) {
  let current = snapshot || (await whenSnapshot?.());
  for (let attempt = 0; attempt < 2; attempt++) {
    const base = current?.payload && typeof current.payload === "object" ? current.payload : payload;
    const existing = mergeDeskPlansByProduct(base.deskPlans);
    const marked = setDeskPlanVersionPublished(existing, id, versionId, published);
    if (!marked.found) throw new Error("这条脚本已经不在历史记录里");
    const plan = marked.plans.find((item) => String(item.id) === String(id)) || existing.find((item) => String(item.id) === String(id));
    const nextPayload = snapshotPayload(base, {
      deskPlans: marked.plans,
      loopItems: markLoopPublished(normalizeLoopItems(base.loopItems), {
        planId: id,
        productName: plan?.name,
        category: plan?.category,
        published,
        publishedAt: published ? new Date().toISOString() : "",
      }),
    });
    try {
      const saved = await client.request("/v1/snapshot", {
        method: "PUT",
        token: session.current.accessToken,
        body: { revision: current?.revision, payload: nextPayload },
      });
      const next = { revision: saved.revision, updatedAt: saved.updatedAt, payload: nextPayload };
      setSnapshot(next);
      return;
    } catch (error) {
      if (attempt > 0 || error.status !== 409) throw error;
      const data = await client.request("/v1/snapshot", { token: session.current.accessToken });
      current = { revision: data.revision, updatedAt: data.updatedAt, payload: data.payload || {} };
    }
  }
}

async function persistDeskPart({ client, session, snapshot, payload, whenSnapshot, setSnapshot, id, change }) {
  let current = snapshot || (await whenSnapshot?.());
  for (let attempt = 0; attempt < 2; attempt++) {
    const base = current?.payload && typeof current.payload === "object" ? current.payload : payload;
    const existing = mergeDeskPlansByProduct(base?.deskPlans);
    const currentPlan = findDeskPlan(existing, id);
    if (!currentPlan) throw new Error("这条脚本已经不在历史记录里");
    const revised = applyDeskPartRegeneration(currentPlan, change);
    if (!revised.found) throw new Error("这次没保存上，请再点一次重新生成");
    const nextPayload = snapshotPayload(base, {
      deskPlans: existing.map((item) => (String(item.id) === String(currentPlan.id) ? revised.plan : item)),
    });
    try {
      const saved = await client.request("/v1/snapshot", {
        method: "PUT",
        token: session.current.accessToken,
        body: { revision: current?.revision, payload: nextPayload },
      });
      setSnapshot({ revision: saved.revision, updatedAt: saved.updatedAt, payload: nextPayload });
      return;
    } catch (error) {
      if (attempt > 0 || error.status !== 409) throw error;
      const data = await client.request("/v1/snapshot", { token: session.current.accessToken });
      current = { revision: data.revision, updatedAt: data.updatedAt, payload: data.payload || {} };
    }
  }
}

async function persistDeskPlan({ client, session, snapshot, payload, plans, whenSnapshot, setSnapshot, plan }) {
  let current = snapshot || (await whenSnapshot?.());
  for (let attempt = 0; attempt < 2; attempt++) {
    const base = current?.payload && typeof current.payload === "object" ? current.payload : payload;
    const existing = mergeDeskPlansByProduct(Array.isArray(base.deskPlans) ? base.deskPlans : plans);
    const rest = existing.filter((item) => String(item.id) !== String(plan.id) && productNameKey(item.name) !== productNameKey(plan.name));
    const nextPayload = snapshotPayload(base, {
      deskPlans: trimDeskPlans([plan, ...rest]),
    });
    try {
      const saved = await client.request("/v1/snapshot", {
        method: "PUT",
        token: session.current.accessToken,
        body: { revision: current?.revision, payload: nextPayload },
      });
      const next = { revision: saved.revision, updatedAt: saved.updatedAt, payload: nextPayload };
      setSnapshot(next);
      return;
    } catch (error) {
      if (attempt > 0 || error.status !== 409) throw error;
      const data = await client.request("/v1/snapshot", { token: session.current.accessToken });
      current = { revision: data.revision, updatedAt: data.updatedAt, payload: data.payload || {} };
    }
  }
}

async function persistDeskPlanRemoval({ client, session, snapshot, payload, whenSnapshot, setSnapshot, id }) {
  let current = snapshot || (await whenSnapshot?.());
  for (let attempt = 0; attempt < 2; attempt++) {
    const base = current?.payload && typeof current.payload === "object" ? current.payload : payload;
    const existing = mergeDeskPlansByProduct(base.deskPlans);
    const nextPayload = snapshotPayload(base, {
      deskPlans: existing.filter((item) => String(item.id) !== String(id)),
    });
    try {
      const saved = await client.request("/v1/snapshot", {
        method: "PUT",
        token: session.current.accessToken,
        body: { revision: current?.revision, payload: nextPayload },
      });
      setSnapshot({ revision: saved.revision, updatedAt: saved.updatedAt, payload: nextPayload });
      return;
    } catch (error) {
      if (attempt > 0 || error.status !== 409) throw error;
      const data = await client.request("/v1/snapshot", { token: session.current.accessToken });
      current = { revision: data.revision, updatedAt: data.updatedAt, payload: data.payload || {} };
    }
  }
}

function productHistoryHint(plan) {
  const count = deskPlanVersions(plan).length + 1;
  const published = (isDeskPlanPublished(plan) ? 1 : 0) + deskPlanVersions(plan).filter((item) => item.published === true).length;
  return [
    count + " 个版本",
    published ? "已发布 " + published : "",
    plan.form === "voice" ? "口播" : "只展示",
    plan.form === "voice" && plan.durationSec ? plan.durationSec + "秒" : "",
    historyTime(plan.savedAt),
  ].filter(Boolean).join(" · ");
}

function planMeta(plan) {
  return [plan.category, plan.form === "voice" ? "口播+展示" : "只展示", plan.form === "voice" && plan.durationSec ? `${plan.durationSec}秒` : ""]
    .filter(Boolean)
    .join(" · ");
}

async function copyPlan(current, notify) {
  const lines = current.form === "voice"
    ? [
        ...(current.beats || []).map((beat) => `${beat.time}｜${beat.visual}｜${beat.spoken}`),
        "",
        current.voice?.text || "",
      ]
    : [
        ...(current.beats || []).map((beat) => `${beat.time}｜${beat.visual}`),
        "",
        current.cover?.line || "",
      ];
  if (current.cover?.hook || current.cover?.shot) {
    lines.push("", "封面", current.cover?.hook || "", current.cover?.shot || "");
  }
  if (current.form !== "voice") {
    for (const item of current.citations || []) lines.push(citationLabel(item));
  }
  await navigator.clipboard.writeText(lines.join("\n").trim());
  notify?.("已复制");
}
