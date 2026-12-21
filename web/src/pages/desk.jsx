import { useEffect, useRef, useState } from "react";
import { askConfirm } from "../confirm.jsx";
import { applyDeskPlanRegeneration, deskPlanVersionAsPlan, deskPlanVersionLabel, deskPlanVersions, findDeskPlan, mergeDeskPlansByProduct, productNameKey, publishFieldsAfterRegeneration, isDeskPlanPublished, removeCurrentDeskPlanVersion, removeDeskPlanVersion, setDeskPlanVersionPublished, trimDeskPlans, voiceFitText, writingRequestChecked, writingRequestMiss } from "../../../shared/desk-plan.js";
import { citationLabel } from "../../../shared/knowledge.js";
import { snapshotPayload } from "../../../shared/experience.js";
import { displayTopics } from "../../../shared/exemplars.js";

export function DeskPage({ client, session, payload, snapshot, setSnapshot, notify, whenSnapshot, onOpen, draftRef }) {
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
  const [history, setHistory] = useState(false);
  const [customShots, setCustomShots] = useState(saved ? saved.customShots : false);
  const [shots, setShots] = useState(saved ? saved.shots : []);

  const latestDraft = useRef(null);
  latestDraft.current = { category, duration, form, name, sellingPoint, visibleFacts, customShots, shots };
  useEffect(() => {
    if (!draftRef) return undefined;
    return () => {
      draftRef.current = latestDraft.current;
    };
  }, [draftRef]);

  useEffect(() => {
    if (!history) return undefined;
    function onKey(event) {
      if (event.key === "Escape") setHistory(false);
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [history]);
  const plans = mergeDeskPlansByProduct(payload.deskPlans);

  async function submit(event) {
    event.preventDefault();
    setBusy(true);
    setNote("正在生成…");
    try {
      const shotList = customShots ? shots.map((item) => item.text.trim()).filter(Boolean) : [];
      if (customShots && !shotList.length) {
        setNote("先写下每一镜拍了什么，或关掉自定义分镜");
        setBusy(false);
        return;
      }
      const body = {
        category,
        durationSec: Number(duration),
        form,
        name: name.trim(),
        sellingPoint: sellingPoint.trim(),
        visibleFacts: visibleFacts.trim(),
        shots: shotList,
      };
      const data = await client.request("/v1/desk-plan", { method: "POST", token: session.current.accessToken, body });
      const generated = {
        ...body,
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
    <div className="stack">
      <div className="desk-top-actions">
        <button type="button" className="secondary" onClick={() => { location.hash = "reviews"; }}>发布后分析</button>
        <button type="button" className="text-btn" onClick={() => setHistory(true)}>历史记录</button>
      </div>
      <form className="sheet" onSubmit={submit}>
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
        <button className="primary" disabled={busy}>{busy ? "正在生成…" : form === "voice" ? "生成配音和脚本" : "生成脚本和封面"}</button>
      </form>
      {history ? (
        <div className="history-layer" onClick={() => setHistory(false)}>
          <aside className="history-drawer" role="dialog" aria-label="历史记录" onClick={(event) => event.stopPropagation()}>
            <header className="history-head">
              <b>历史记录</b>
              <button type="button" className="text-btn" onClick={() => setHistory(false)}>关闭</button>
            </header>
            {plans.length ? plans.map((item) => (
              <div className="plan-row-wrap" key={item.id}>
                <button
                  type="button"
                  className="plan-row"
                  onClick={() => {
                    setHistory(false);
                    onOpen?.(item.id);
                  }}
                >
                  <strong>{item.name || "未命名"}</strong>
                  <span className="hint">{productHistoryHint(item)}</span>
                </button>
                {isDeskPlanPublished(item) ? (
                  <button type="button" className="secondary" onClick={() => { location.hash = "analyze-plan/" + item.id; }}>发布后分析</button>
                ) : null}
              </div>
            )) : <p className="file-empty">还没有</p>}
          </aside>
        </div>
      ) : null}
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
    extraPrompt: String(plan?.extraPrompt || ""),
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
    <>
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
      <label className="field">
        品类
        <select value={category} onChange={(event) => setCategory(event.target.value)}>
          <option value="零食">零食</option>
          <option value="饮品">饮品</option>
        </select>
      </label>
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
      <label className="field">
        产品名
        <input value={name} maxLength={40} required={nameRequired} onChange={(event) => setName(event.target.value)} />
      </label>
      <label className="field">
        这一个卖点
        <input value={sellingPoint} maxLength={40} required={nameRequired} onChange={(event) => setSellingPoint(event.target.value)} />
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
    </>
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
  const [viewVersionId, setViewVersionId] = useState("");
  const [regenMark, setRegenMark] = useState("");
  const versions = deskPlanVersions(plan);
  const viewVersion = versions.find((item) => String(item.id) === String(viewVersionId)) || null;
  const shown = viewVersion ? versionAsPage(plan, viewVersion) : plan;
  const briefKey = `${plan?.id || ""}:${viewVersionId}:${shown?.savedAt || ""}`;
  useEffect(() => {
    setBrief(briefFromPlan(shown));
  }, [briefKey]);
  useEffect(() => {
    setVersionsOpen(false);
    setRepublishOpen(false);
    setViewVersionId("");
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
    const durationSec = Number(brief.duration);
    const nextForm = brief.form === "voice" ? "voice" : "show";
    const shotList = shotTexts(brief.shots, brief.customShots);
    if (!brief.name.trim() || !brief.sellingPoint.trim()) {
      setNote("产品名和卖点都要填");
      setBusy(false);
      return;
    }
    if (!Number.isInteger(durationSec) || durationSec < 5 || durationSec > 60) {
      setNote("时长请填 5 到 60 秒");
      setBusy(false);
      return;
    }
    if (brief.customShots && !shotList.length) {
      setNote("先写下每一镜拍了什么，或关掉自定义分镜");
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
    setNote(briefChanged ? "正在按改过的成片、卖点、时长和分镜再生成一版…" : (fromHistory ? "正在按所选历史版本重新生成…" : "正在重新生成…"));
    try {
      const body = {
        category: brief.category,
        durationSec,
        form: nextForm,
        name: brief.name.trim(),
        sellingPoint: brief.sellingPoint.trim(),
        visibleFacts: brief.visibleFacts.trim(),
        shots: shotList,
        extraPrompt: brief.extraPrompt.trim(),
        previousVoice: briefChanged || nextForm !== "voice" ? "" : String(base.voice?.text || "").trim(),
      };
      // 成片、卖点、时长或分镜改了，就按新的来写，不再守着旧稿。只改「这次要改的」时，才拿这一版当底稿。
      const basePayload = fromHistory && !briefChanged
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
        versionId: version.id,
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
    if (!(await askConfirm("确定删除当前这一版？删除后不能恢复。"))) return;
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
      notify?.("已删除当前这一版");
    } catch (error) {
      setNote(error.message || "没删掉");
    } finally {
      setBusy(false);
    }
  }

  async function deleteVersion(version) {
    if (busy || !version) return;
    if (!(await askConfirm("确定删除这个历史版本？删除后不能恢复。"))) return;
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
      notify?.("已删除这个历史版本");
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
            {shown.durationSec ? <span className="plan-tag">{shown.durationSec} 秒</span> : null}
            {viewVersion ? <span className="plan-tag">{historyTime(viewVersion.savedAt) || "历史版本"}</span> : null}
          </div>
          <div className="plan-bar-actions">
            <button type="button" className="plan-btn" disabled={busy} onClick={() => { setRepublishOpen(false); setVersionsOpen(true); }}>
              {versions.length ? `历史 ${versions.length} 版` : "历史"}
            </button>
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
            {viewVersion ? <button type="button" className="plan-btn" onClick={() => setViewVersionId("")}>回到当前</button> : null}
            <button type="button" className="plan-btn" disabled={busy} onClick={() => copyPlan(shown, notify)}>复制</button>
            <button type="button" className="plan-btn is-danger" disabled={busy} onClick={viewVersion ? () => deleteVersion(viewVersion) : deleteCurrent}>删除</button>
            <button type="button" className="plan-go" disabled={busy} onClick={() => { setVersionsOpen(false); setRepublishOpen(true); }}>再发一版</button>
          </div>
        </div>
        <div className="plan-split">
          <div className="plan-main">
            {regenMark ? <p className="regen-result">{regenMark}</p> : null}
            {shown.form === "voice" && writingRequestChecked(shown) && writingRequestMiss(shown, shown.voice?.text) ? (
              <p className="regen-result is-miss">这版没有按你写的要求：{writingRequestMiss(shown, shown.voice?.text)}</p>
            ) : null}
            {shown.form === "voice" && writingRequestChecked(shown) && !writingRequestMiss(shown, shown.voice?.text) ? (
              <p className="regen-result">这版按你写的要求生成。</p>
            ) : null}
            <PlanBody plan={shown} />
            <section className="revise-box">
              <h2 className="section-title">这次要改的</h2>
              <p className="hint">按你写的改当前这一版。成片、卖点、时长、分镜要换，用右上角的再发一版。</p>
              <textarea
                value={brief.extraPrompt}
                maxLength={500}
                placeholder="比如：开头不要说天，第一句短一点，价格放在第二句。"
                onChange={(event) => setBrief((current) => ({ ...current, extraPrompt: event.target.value }))}
              />
              {!republishOpen && note ? <p className="status">{note}</p> : null}
              <button type="button" className="primary" disabled={busy} onClick={() => regenerate(viewVersion)}>
                {busy ? "正在按这个调整…" : "按这个调整当前这一版"}
              </button>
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
            <p className="hint">同一产品再拍一条。可以改成只展示，或换卖点、时长、分镜。生成后现在这一版留在历史里。</p>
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
                <li className={viewVersion ? "version-item" : "version-item is-current"}>
                  <button
                    type="button"
                    className="version-row"
                    disabled={busy}
                    onClick={() => { setViewVersionId(""); setVersionsOpen(false); }}
                  >
                    <strong>{historyTime(plan.savedAt) || "未知时间"} · 当前</strong>
                    <span className="hint">{deskPlanVersionLabel(plan)}</span>
                  </button>
                </li>
                {versions.map((item) => {
                  const current = String(viewVersionId) === String(item.id);
                  return (
                    <li key={item.id} className={current ? "version-item is-current" : "version-item"}>
                      <button
                        type="button"
                        className="version-row"
                        disabled={busy}
                        onClick={() => { setViewVersionId(item.id); setVersionsOpen(false); }}
                      >
                        <strong>{historyTime(item.savedAt) || "未知时间"}</strong>
                        <span className="hint">{deskPlanVersionLabel(item)}</span>
                      </button>
                      <div className="version-actions">
                        <button type="button" className="secondary" disabled={busy} onClick={() => publishVersion(item)}>
                          {item.published ? "取消已发布" : "标为已发布"}
                        </button>
                        <button type="button" className="text-btn" disabled={busy} onClick={() => deleteVersion(item)}>删除</button>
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
  const source = String(text || "");
  const re = /\{(黄|红)\}([\s\S]*?)\{\/\1\}/g;
  const parts = [];
  let last = 0;
  let key = 0;
  let mark;
  while ((mark = re.exec(source))) {
    if (mark.index > last) parts.push(source.slice(last, mark.index));
    parts.push(<span key={key} className={mark[1] === "红" ? "sub-red" : "sub-yellow"}>{mark[2]}</span>);
    key += 1;
    last = mark.index + mark[0].length;
  }
  if (last < source.length) parts.push(source.slice(last));
  return parts;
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

function PlanBody({ plan }) {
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
      {voice ? (
        <section className="plan-block">
          <h2 className="section-title">配音全文</h2>
          <p className="script-read"><VoiceMarkup text={plan.voice?.text} /></p>
          <p className="hint">黄字、红字是字幕要换的颜色，没标颜色的是白字。{voiceFitText(plan.voice)}</p>
        </section>
      ) : null}
      {voice ? null : (
        <>
          <section className="plan-block">
            <h2 className="section-title">全程文案</h2>
            <p className="cover-title">{plan.cover?.line}</p>
            <p className="hint">{plan.cover?.reason}</p>
          </section>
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

function PublishMetaEditor({ plan, versionId = "", client, session, payload, snapshot, setSnapshot, whenSnapshot, notify }) {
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
    if (busy) return;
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
        <button type="button" className="text-btn" onClick={() => setEditing((open) => !open)}>{editing ? "收起" : "编辑"}</button>
      </div>
      {editing ? (
        <form className="sheet" onSubmit={save}>
          <label className="field">标题<input value={postTitle} maxLength={80} placeholder="选填" onChange={(event) => setPostTitle(event.target.value)} /></label>
          <label className="field">简介<textarea value={brief} rows={3} placeholder="选填" onChange={(event) => setBrief(event.target.value)} /></label>
          <label className="field">话题<input value={topics} maxLength={200} placeholder="选填，多个用空格分开" onChange={(event) => setTopics(event.target.value)} /></label>
          {note ? <p className="status">{note}</p> : null}
          <button type="submit" className="secondary" disabled={busy}>{busy ? "保存中…" : "保存"}</button>
        </form>
      ) : (
        <dl className="pub-read">
          <div><dt>标题</dt><dd>{postTitle || "还没有"}</dd></div>
          <div><dt>简介</dt><dd>{brief || "还没有"}</dd></div>
          <div><dt>话题</dt><dd>{topics || "还没有"}</dd></div>
        </dl>
      )}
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
    const nextPayload = snapshotPayload(base, { deskPlans: marked.plans });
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
    plan.durationSec ? plan.durationSec + "秒" : "",
    historyTime(plan.savedAt),
  ].filter(Boolean).join(" · ");
}

function planMeta(plan) {
  return [plan.category, plan.form === "voice" ? "口播+展示" : "只展示", plan.durationSec ? `${plan.durationSec}秒` : ""]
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
        current.cover?.reason || "",
      ];
  if (current.form !== "voice") {
    for (const item of current.citations || []) lines.push(citationLabel(item));
  }
  await navigator.clipboard.writeText(lines.join("\n").trim());
  notify?.("已复制");
}
