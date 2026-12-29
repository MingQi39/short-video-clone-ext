import { useState } from "react";
import { askConfirm } from "../confirm.jsx";
import { snapshotPayload } from "../../../shared/experience.js";
import { fileToWavBase64 } from "../wav.js";

export function AnalyzePage({ client, session, payload, snapshot, setSnapshot, notify, whenSnapshot, onOpen }) {
  const [category, setCategory] = useState("零食");
  const [title, setTitle] = useState("");
  const [script, setScript] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState(null);
  const items = Array.isArray(payload.experiences) ? payload.experiences : [];

  async function onAudio(event) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setBusy(true);
    setNote("正在用豆包识别…");
    try {
      const audioBase64 = await fileToWavBase64(file);
      const data = await client.request("/v1/asr", {
        method: "POST",
        token: session.current.accessToken,
        body: { audioBase64, format: "wav" },
      });
      const text = String(data.result?.text || "").trim();
      if (!text) throw new Error("没有识别到人声");
      setScript(text);
      if (!title.trim()) setTitle(file.name.replace(/\.[^.]+$/, ""));
      setNote(data.result?.cached ? "这条识别过，已用上次的结果" : "识别完成");
    } catch (error) {
      setNote(error.message || "识别失败");
    } finally {
      setBusy(false);
    }
  }

  async function accumulate() {
    if (script.trim().length < 8) {
      setNote("先把脚本放进来");
      return;
    }
    setBusy(true);
    setDraft(null);
    setNote("正在生成收获…");
    try {
      const data = await client.request("/v1/script-analysis", {
        method: "POST",
        token: session.current.accessToken,
        body: { category, title: title.trim(), script: script.trim() },
      });
      setDraft(data.result);
      setNote("看一下。合适再存进知识库");
    } catch (error) {
      setNote(error.message || "没生成");
    } finally {
      setBusy(false);
    }
  }

  async function saveDraft() {
    if (!draft) return;
    setBusy(true);
    setNote("正在存进知识库…");
    try {
      const current = snapshot || (await whenSnapshot?.());
      const base = current?.payload && typeof current.payload === "object" ? current.payload : payload;
      const nextPayload = snapshotPayload(base, {
        experiences: [draft, ...(Array.isArray(base.experiences) ? base.experiences : []).filter((item) => item?.id !== draft.id)].slice(0, 40),
      });
      const saved = await client.request("/v1/snapshot", {
        method: "PUT",
        token: session.current.accessToken,
        body: { revision: current?.revision, payload: nextPayload },
      });
      setSnapshot({ revision: saved.revision, updatedAt: saved.updatedAt, payload: nextPayload });
      setDraft(null);
      setNote("已存进知识库");
      notify?.("已存进知识库");
      onOpen?.(draft.id);
    } catch (error) {
      setNote(error.message || "没存上");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="stack">
      <form className="sheet" onSubmit={(event) => event.preventDefault()}>
        {note ? <p className="status">{note}</p> : null}
        <div className="field">
          <span>品类</span>
          <div className="seg" role="group" aria-label="品类">
            {["零食", "饮品"].map((item) => (
              <button key={item} type="button" aria-pressed={category === item} onClick={() => setCategory(item)}>{item}</button>
            ))}
          </div>
        </div>
        <label className="field">
          标题
          <input value={title} maxLength={40} onChange={(event) => setTitle(event.target.value)} />
        </label>
        <label className="field">
          脚本
          <textarea value={script} onChange={(event) => { setDraft(null); setScript(event.target.value); }} required />
        </label>
        <label className="file-btn">
          豆包识别语音
          <input type="file" accept="audio/*,video/*" onChange={onAudio} />
        </label>
        <button type="button" className="primary" disabled={busy} onClick={accumulate}>
          {busy && !draft ? "正在生成…" : "积累"}
        </button>
      </form>
      {draft ? (
        <section className="sheet">
          <h2 className="section-title">收获</h2>
          <p className="cover-line">{draft.summary}</p>
          {(draft.patterns || []).length ? (
            <>
              <h2 className="section-title">能用的</h2>
              <ul>{draft.patterns.map((row) => <li key={row}>{row}</li>)}</ul>
            </>
          ) : null}
          <button type="button" className="primary" disabled={busy} onClick={saveDraft}>存知识库</button>
        </section>
      ) : null}
      {items.length ? (
        <section className="stack">
          <h2 className="section-title">分析过的</h2>
          {items.slice(0, 12).map((item) => (
            <button key={item.id} type="button" className="plan-row" onClick={() => onOpen?.(item.id)}>
              <strong>{item.title || "未命名"} · {item.category}</strong>
              <span className="hint">{item.summary}</span>
            </button>
          ))}
        </section>
      ) : null}
    </div>
  );
}

export function AnalysisPage({ item, notify, onDelete }) {
  if (!item) return <p className="status">这版不在了</p>;
  return (
    <article className="plan-page">
      <p className="plan-meta">{item.category}</p>
      <section>
        <h2 className="section-title">收获</h2>
        <p className="cover-line">{item.summary}</p>
      </section>
      {(item.patterns || []).length ? (
        <section>
          <h2 className="section-title">能用的</h2>
          <ul>{item.patterns.map((row) => <li key={row}>{row}</li>)}</ul>
        </section>
      ) : null}
      {item.script ? (
        <section>
          <h2 className="section-title">原脚本</h2>
          <p>{item.script}</p>
        </section>
      ) : null}
      <div className="duration">
        <button type="button" className="secondary" onClick={() => copyAnalysis(item, notify)}>复制分析</button>
        <button type="button" className="text-btn" onClick={async () => { if (await askConfirm("确定删除这条分析？删除后不能恢复。")) onDelete?.(); }}>删除</button>
      </div>
    </article>
  );
}

async function copyAnalysis(item, notify) {
  const lines = [item.summary, "", ...(item.patterns || [])];
  await navigator.clipboard.writeText(lines.filter(Boolean).join("\n"));
  notify?.("已复制");
}
