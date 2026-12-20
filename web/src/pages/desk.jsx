import { useEffect, useRef, useState } from "react";
import { applyDeskPlanRegeneration, deskPlanVersionAsPlan, deskPlanVersionLabel, deskPlanVersions, publishFieldsAfterRegeneration, isDeskPlanPublished, removeDeskPlanVersion, restoreDeskPlanVersion, setDeskPlanPublished, trimDeskPlans, voiceFitText } from "../../../shared/desk-plan.js";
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
  const plans = Array.isArray(payload.deskPlans) ? payload.deskPlans : [];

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
      const nextPlan = {
        id: crypto.randomUUID(),
        savedAt: new Date().toISOString(),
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
        <div className="field">
          <span>成片</span>
          <div className="duration">
            <label className="radio">
              <input type="radio" name="desk-form" checked={form === "show"} onChange={() => setForm("show")} />
              只展示
            </label>
            <label className="radio">
              <input type="radio" name="desk-form" checked={form === "voice"} onChange={() => setForm("voice")} />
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
                  name="desk-duration"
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
          <input value={name} maxLength={40} onChange={(event) => setName(event.target.value)} required />
        </label>
        <label className="field">
          这一个卖点
          <input value={sellingPoint} maxLength={40} onChange={(event) => setSellingPoint(event.target.value)} required />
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
            <p className="hint">按拍摄顺序写每一镜拍了什么。配音会跟着这些镜头写，不把动作念出来。</p>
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
                <button type="button" className="text-btn" onClick={() => { if (!window.confirm("确定删除镜头 " + (index + 1) + "？")) return; setShots((list) => list.filter((item) => item.id !== shot.id)); }}>删除</button>
              </div>
            ))}
            {shots.length < 12 ? (
              <button type="button" className="text-btn" onClick={() => setShots((list) => [...list, blankShot()])}>添加分镜</button>
            ) : null}
          </div>
        ) : null}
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
                  <strong>{item.name || "未命名"} · {item.form === "voice" ? "口播" : "只展示"} · {item.durationSec}秒</strong>
                  <span className="hint">{[isDeskPlanPublished(item) ? "已发布" : "", historyTime(item.savedAt), item.cover?.line].filter(Boolean).join(" · ")}</span>
                </button>
                {isDeskPlanPublished(item) ? (
        <button type="button" className="secondary" onClick={() => { location.hash = "analyze-plan/" + item.id; }}>发布后分析</button>
      ) : null}
      <PublishButton
                  plan={item}
                  client={client}
                  session={session}
                  payload={payload}
                  snapshot={snapshot}
                  setSnapshot={setSnapshot}
                  whenSnapshot={whenSnapshot}
                  notify={notify}
                />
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
  const [extraPrompt, setExtraPrompt] = useState(() => String(plan?.extraPrompt || ""));
  const [viewVersionId, setViewVersionId] = useState("");
  const [versionsOpen, setVersionsOpen] = useState(false);
  useEffect(() => {
    setExtraPrompt(String(plan?.extraPrompt || ""));
  }, [plan?.id, plan?.savedAt]);
  useEffect(() => {
    setViewVersionId("");
    setVersionsOpen(false);
  }, [plan?.id]);
  useEffect(() => {
    if (!versionsOpen) return undefined;
    function onKey(event) {
      if (event.key === "Escape") setVersionsOpen(false);
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [versionsOpen]);
  if (!plan) return <p className="status">这版不在了</p>;

  const versions = deskPlanVersions(plan);

  async function regenerate(fromVersion = null) {
    if (busy) return;
    setBusy(true);
    const fromHistory = Boolean(fromVersion && typeof fromVersion === "object" && fromVersion.id);
    const base = fromHistory ? fromVersion : plan;
    const pick = (key) => (fromHistory ? base[key] : plan[key]);
    setNote(fromHistory ? "正在按所选历史版本重新生成…" : "正在重新生成…");
    try {
      const body = {
        category: pick("category") || plan.category,
        durationSec: Number(pick("durationSec") || plan.durationSec),
        form: (pick("form") || plan.form) === "voice" ? "voice" : "show",
        name: String(pick("name") || "").trim(),
        sellingPoint: String(pick("sellingPoint") || "").trim(),
        visibleFacts: String(pick("visibleFacts") || "").trim(),
        shots: Array.isArray(pick("shots")) ? pick("shots") : [],
        extraPrompt: extraPrompt.trim(),
        previousVoice: String(base.voice?.text || "").trim(),
      };
      // 基于历史版本时，把所选那一版的分镜、配音、封面和发布信息整版作为底稿交给服务端。
      const basePayload = fromHistory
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
      setViewVersionId("");
      setVersionsOpen(false);
      setNote("");
      notify?.(fromHistory ? "已按历史版本重新生成，旧版已保留" : "已重新生成，旧版已保留");
    } catch (error) {
      setNote(error.message || "重新生成失败");
    } finally {
      setBusy(false);
    }
  }

  async function useVersion(version) {
    if (busy || !version) return;
    setBusy(true);
    setNote("正在换成这版…");
    try {
      const { plan: nextPlan, found } = restoreDeskPlanVersion(plan, version.id);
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
      setViewVersionId("");
      setVersionsOpen(false);
      setNote("");
      notify?.("已换成这版，刚才那版也留在历史里");
    } catch (error) {
      setNote(error.message || "没换上");
    } finally {
      setBusy(false);
    }
  }

  async function deleteVersion(version) {
    if (busy || !version) return;
    if (!window.confirm("确定删除这个历史版本？删除后不能恢复。")) return;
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
        <div className="plan-top-actions">
          <button type="button" className="text-btn" onClick={() => setVersionsOpen(true)}>
            {versions.length ? `生成历史版本 · ${versions.length}` : "生成历史版本"}
          </button>
        </div>
        <div className="plan-publish">
          <p className="plan-meta">{planMeta(plan)}{isDeskPlanPublished(plan) ? " · 已发布" : ""}{versions.length ? ` · 历史 ${versions.length} 版` : ""}</p>
          <PublishButton
            plan={plan}
            client={client}
            session={session}
            payload={payload}
            snapshot={snapshot}
            setSnapshot={setSnapshot}
            whenSnapshot={whenSnapshot}
            notify={notify}
          />
        </div>
        <PlanBody plan={plan} />
        <PublishMetaEditor
          plan={plan}
          client={client}
          session={session}
          payload={payload}
          snapshot={snapshot}
          setSnapshot={setSnapshot}
          whenSnapshot={whenSnapshot}
          notify={notify}
        />
        {note ? <p className="status">{note}</p> : null}
        <label className="field">
          这次要改的
          <textarea
            value={extraPrompt}
            maxLength={500}
            placeholder="比如：开头不要说天，味道再短一点。留空就按原来的规则重写。"
            onChange={(event) => setExtraPrompt(event.target.value)}
          />
        </label>
        <div className="actions">
          <button type="button" className="primary" disabled={busy} onClick={() => regenerate(null)}>
            {busy ? "正在重新生成…" : "重新生成"}
          </button>
          <button type="button" className="secondary" disabled={busy} onClick={() => copyPlan(plan, notify)}>复制这版</button>
        </div>
      </article>
      {versionsOpen ? (
        <div className="history-layer" onClick={() => setVersionsOpen(false)}>
          <aside className="history-drawer" role="dialog" aria-label="生成历史版本" onClick={(event) => event.stopPropagation()}>
            <header className="history-head">
              <b>生成历史版本</b>
              <button type="button" className="text-btn" onClick={() => setVersionsOpen(false)}>关闭</button>
            </header>
            <section className="plan-versions">
              <p className="hint">重新生成后，旧的不会丢掉。可以打开查看，换成当前版，或在某一版上按「这次要改的」再生成。</p>
              {versions.length ? (
                <ul className="version-list">
                  {versions.map((item) => {
                    const open = String(viewVersionId) === String(item.id);
                    return (
                      <li key={item.id} className={open ? "version-item is-open" : "version-item"}>
                        <button
                          type="button"
                          className="version-row"
                          disabled={busy}
                          onClick={() => setViewVersionId(open ? "" : item.id)}
                        >
                          <strong>{historyTime(item.savedAt) || "未知时间"}</strong>
                          <span className="hint">{deskPlanVersionLabel(item)}</span>
                        </button>
                        <div className="version-actions">
                          <button type="button" className="secondary" disabled={busy} onClick={() => setViewVersionId(open ? "" : item.id)}>
                            {open ? "收起" : "查看"}
                          </button>
                          <button type="button" className="secondary" disabled={busy} onClick={() => useVersion(item)}>用这版</button>
                          <button type="button" className="primary" disabled={busy} onClick={() => regenerate(item)}>基于这版重新生成</button>
                          <button type="button" className="text-btn" disabled={busy} onClick={() => deleteVersion(item)}>删除</button>
                        </div>
                        {open ? (
                          <div className="version-preview">
                            <PlanBody plan={deskPlanVersionAsPlan(plan, item)} />
                          </div>
                        ) : null}
                      </li>
                    );
                  })}
                </ul>
              ) : (
                <p className="file-empty">还没有历史版本。点上面的重新生成后，现在这版会留在这里。</p>
              )}
            </section>
          </aside>
        </div>
      ) : null}
    </>
  );
}

function PlanBody({ plan }) {
  const voice = plan.form === "voice";
  const captions = !voice && (plan.beats || []).some((beat) => beat.caption);
  return (
    <>
      {plan.shots?.length ? (
        <section>
          <h2 className="section-title">分镜</h2>
          <ol className="plain">
            {plan.shots.map((text, index) => <li key={`${index}-${text}`}>{text}</li>)}
          </ol>
        </section>
      ) : null}
      <section>
        <h2 className="section-title">{voice ? "画面和配音" : "画面"}</h2>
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
                {voice ? <td><b>{beat.spoken}</b></td> : null}
                {captions ? <td><b>{beat.caption}</b></td> : null}
              </tr>
            ))}
          </tbody>
        </table>
      </section>
      {voice ? (
        <section>
          <h2 className="section-title">配音</h2>
          <p className="cover-line">{plan.voice?.text}</p>
          <p className="hint">{voiceFitText(plan.voice)}</p>
        </section>
      ) : null}
      <section>
        <h2 className="section-title">{voice ? "封面" : "全程文案"}</h2>
        <p className="cover-line">{plan.cover?.line}</p>
        <p className="hint">{plan.cover?.reason}</p>
      </section>
      {(plan.compliance || []).length ? (
        <ul>{plan.compliance.map((item) => <li key={item}>{item}</li>)}</ul>
      ) : null}
      {(plan.citations || []).length ? (
        <ul className="plain">
          {plan.citations.map((item) => <li key={`${item.source}-${item.title}`}>{citationLabel(item)}</li>)}
        </ul>
      ) : null}
    </>
  );
}

function PublishMetaEditor({ plan, client, session, payload, snapshot, setSnapshot, whenSnapshot, notify }) {
  const [postTitle, setPostTitle] = useState(String(plan?.postTitle || ""));
  const [brief, setBrief] = useState(String(plan?.brief || ""));
  const [topics, setTopics] = useState(displayTopics(plan?.topics));
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  useEffect(() => {
    setPostTitle(String(plan?.postTitle || ""));
    setBrief(String(plan?.brief || ""));
    setTopics(displayTopics(plan?.topics));
  }, [plan?.id, plan?.postTitle, plan?.brief, plan?.topics]);
  async function save(event) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setNote("");
    try {
      let current = snapshot || (await whenSnapshot?.());
      for (let attempt = 0; attempt < 2; attempt++) {
        const base = current?.payload && typeof current.payload === "object" ? current.payload : payload;
        const existing = Array.isArray(base?.deskPlans) ? base.deskPlans : [];
        if (!existing.some((item) => item.id === plan.id)) throw new Error("这条脚本已经不在历史记录里");
        const nextPlans = existing.map((item) => item.id === plan.id
          ? { ...item, postTitle: postTitle.trim().slice(0, 80), brief: brief.trim().slice(0, 500), topics: topics.trim().slice(0, 200) }
          : item);
        const nextPayload = snapshotPayload(base, { deskPlans: nextPlans });
        try {
          const saved = await client.request("/v1/snapshot", { method: "PUT", token: session.current.accessToken, body: { revision: current?.revision, payload: nextPayload } });
          setSnapshot({ revision: saved.revision, updatedAt: saved.updatedAt, payload: nextPayload });
          setNote("已保存标题、简介、话题");
          notify?.("已保存");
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
    <form className="sheet" onSubmit={save}>
      <h2 className="section-title">发布信息</h2>
      <p className="hint">生成时会一起写出标题、简介、话题；标为已发布时自动带上。没有的可以在这里补，也可以改。</p>
      <label className="field">标题<input value={postTitle} maxLength={80} placeholder="选填" onChange={(event) => setPostTitle(event.target.value)} /></label>
      <label className="field">简介<textarea value={brief} rows={3} placeholder="选填" onChange={(event) => setBrief(event.target.value)} /></label>
      <label className="field">话题<input value={topics} maxLength={200} placeholder="选填，多个用空格分开" onChange={(event) => setTopics(event.target.value)} /></label>
      {note ? <p className="status">{note}</p> : null}
      <button type="submit" className="secondary" disabled={busy}>{busy ? "保存中…" : "保存发布信息"}</button>
    </form>
  );
}

function PublishButton({ plan, client, session, payload, snapshot, setSnapshot, whenSnapshot, notify }) {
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
      {busy ? "保存中…" : published ? "取消已发布" : "已发布"}
    </button>
  );
}

async function persistDeskPlanPublished({ client, session, snapshot, payload, whenSnapshot, setSnapshot, id, published }) {
  let current = snapshot || (await whenSnapshot?.());
  for (let attempt = 0; attempt < 2; attempt++) {
    const base = current?.payload && typeof current.payload === "object" ? current.payload : payload;
    const existing = Array.isArray(base.deskPlans) ? base.deskPlans : [];
    const marked = setDeskPlanPublished(existing, id, published);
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
    const existing = Array.isArray(base.deskPlans) ? base.deskPlans : plans;
    const nextPayload = snapshotPayload(base, {
      deskPlans: trimDeskPlans([plan, ...existing.filter((item) => item.id !== plan.id)]),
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
        "",
        current.cover?.line || "",
      ]
    : [
        ...(current.beats || []).map((beat) => `${beat.time}｜${beat.visual}`),
        "",
        current.cover?.line || "",
        current.cover?.reason || "",
      ];
  for (const item of current.citations || []) lines.push(citationLabel(item));
  await navigator.clipboard.writeText(lines.join("\n").trim());
  notify?.("已复制");
}
