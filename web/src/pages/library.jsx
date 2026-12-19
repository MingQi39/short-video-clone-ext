import { useEffect, useState } from "react";
import { snapshotPayload } from "../../../shared/experience.js";
import { EXEMPLAR_LIMIT, cleanCaptionBatch, mergeExemplars, voiceStylePlan } from "../../../shared/exemplars.js";

export function ScriptLibraryPage({ client, session, snapshot, setSnapshot, whenSnapshot, notify }) {
  const [track, setTrack] = useState("零食");
  const [pasting, setPasting] = useState(false);
  const [draft, setDraft] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState("");
  const exemplars = Array.isArray(snapshot?.payload?.exemplars) ? snapshot.payload.exemplars : [];
  const voiceStyles = snapshot?.payload?.voiceStyles && typeof snapshot.payload.voiceStyles === "object" ? snapshot.payload.voiceStyles : {};
  const current = selectedScript(open, exemplars, voiceStyles);
  const libraryChanged = ["零食", "饮品"].some((item) => voiceStylePlan({
    form: "voice",
    category: item,
    exemplars,
    voiceStyles,
  }).action !== "keep");

  useEffect(() => {
    if (!pasting) return undefined;
    function onKey(event) {
      if (event.key === "Escape" && !busy) setPasting(false);
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [pasting, busy]);

  async function savePasted() {
    if (busy) return;
    const { items } = cleanCaptionBatch([{ name: "粘贴", text: draft }]);
    if (!items.length) {
      setNote("贴进来的字幕里没有可用的口播");
      return;
    }
    setBusy(true);
    setNote("");
    try {
      const currentSnap = snapshot || (await whenSnapshot?.());
      const base = currentSnap?.payload && typeof currentSnap.payload === "object" ? currentSnap.payload : {};
      const titled = items.map((item) => ({ ...item, title: titleFromScript(item.script) }));
      const nextExemplars = mergeExemplars(base.exemplars, titled, { category: track });
      await saveLibrary(currentSnap, { exemplars: nextExemplars });
      setDraft("");
      setPasting(false);
      setOpen(nextExemplars[0]?.id ? `exemplar:${nextExemplars[0].id}` : "");
      const capNote = nextExemplars.length >= EXEMPLAR_LIMIT ? "库里只留最近 50 条。" : "";
      setNote(`${capNote}已收下。下次生成口播时会按最新脚本库重收写法。`);
      notify?.("已收下");
    } catch (error) {
      setNote(error.message || "没存上");
    } finally {
      setBusy(false);
    }
  }

  async function removeExemplar(id) {
    if (!id || busy) return;
    setBusy(true);
    setNote("");
    try {
      const currentSnap = snapshot || (await whenSnapshot?.());
      const base = currentSnap?.payload && typeof currentSnap.payload === "object" ? currentSnap.payload : {};
      const nextExemplars = (Array.isArray(base.exemplars) ? base.exemplars : []).filter((item) => item.id !== id);
      await saveLibrary(currentSnap, { exemplars: nextExemplars });
      setOpen("");
      setNote("已删除。下次生成口播时会按最新脚本库重收写法。");
      notify?.("已删除");
    } catch (error) {
      setNote(error.message || "没删掉");
    } finally {
      setBusy(false);
    }
  }

  async function saveLibrary(currentSnap, patch) {
    let snap = currentSnap;
    for (let attempt = 0; attempt < 2; attempt++) {
      const base = snap?.payload && typeof snap.payload === "object" ? snap.payload : {};
      const nextPayload = snapshotPayload(base, patch);
      try {
        const saved = await client.request("/v1/snapshot", {
          method: "PUT",
          token: session.current.accessToken,
          body: { revision: snap?.revision, payload: nextPayload },
        });
        setSnapshot?.({ revision: saved.revision, updatedAt: saved.updatedAt, payload: nextPayload });
        return;
      } catch (error) {
        if (attempt > 0 || error.status !== 409) throw error;
        const data = await client.request("/v1/snapshot", { token: session.current.accessToken });
        snap = { revision: data.revision, updatedAt: data.updatedAt, payload: data.payload || {} };
      }
    }
  }

  return (
    <div className={`file-browser${current ? " reading" : ""}`}>
      <aside className="file-tree">
        {note ? <p className="status">{note}</p> : null}
        <div className="tree-field">
          <select aria-label="脚本品类" value={track} onChange={(event) => setTrack(event.target.value)}>
            <option value="零食">零食</option>
            <option value="饮品">饮品</option>
          </select>
          <button type="button" className="file-btn tree-upload" disabled={busy} onClick={() => { setNote(""); setPasting(true); }}>
            上传字幕
          </button>
        </div>
        <p className="file-empty">
          {exemplars.length ? `已有 ${exemplars.length}/50` : "把字幕贴进来。时间轴会去掉，只留口播。"}
          {libraryChanged ? " 脚本库有更新，下次生成口播时重收写法。" : ""}
        </p>
        {["零食", "饮品"].map((item) => voiceStyles[item]?.text ? (
          <button
            key={item}
            type="button"
            className="file-row"
            aria-current={open === `style:${item}` ? "true" : undefined}
            onClick={() => setOpen(`style:${item}`)}
          >
            {item}写法
          </button>
        ) : null)}
        {exemplars.map((item) => (
          <button
            key={item.id}
            type="button"
            className="file-row"
            aria-current={open === `exemplar:${item.id}` ? "true" : undefined}
            onClick={() => setOpen(`exemplar:${item.id}`)}
          >
            {item.category} · {item.title}
          </button>
        ))}
      </aside>
      <ScriptView
        doc={current}
        busy={busy}
        onBack={() => setOpen("")}
        onDelete={current?.kind === "exemplar" ? () => removeExemplar(current.id) : undefined}
      />
      {pasting ? (
        <div className="paste-layer" onClick={() => { if (!busy) setPasting(false); }}>
          <form
            className="paste-sheet"
            role="dialog"
            aria-label="上传字幕"
            onClick={(event) => event.stopPropagation()}
            onSubmit={(event) => { event.preventDefault(); savePasted(); }}
          >
            <h2 className="section-title">上传字幕</h2>
            <p className="hint">把字幕贴进来。时间轴会去掉，只留口播。</p>
            <textarea
              aria-label="字幕"
              value={draft}
              autoFocus
              placeholder="贴在这里"
              onChange={(event) => setDraft(event.target.value)}
            />
            <div className="paste-actions">
              <button type="submit" className="primary" disabled={busy}>{busy ? "正在收下…" : "收下"}</button>
              <button type="button" className="secondary" disabled={busy} onClick={() => setPasting(false)}>取消</button>
            </div>
          </form>
        </div>
      ) : null}
    </div>
  );
}

function ScriptView({ doc, busy, onBack, onDelete }) {
  if (!doc) return <div className="file-view" />;
  return (
    <section className="file-view">
      <header className="file-bar">
        <button type="button" className="text-btn file-back" onClick={onBack}>返回</button>
        <b className="file-name">{doc.title}</b>
        {onDelete ? <button type="button" className="text-btn file-copy" disabled={busy} onClick={onDelete}>删除</button> : null}
      </header>
      <article className="md-doc">
        <h1>{doc.title}</h1>
        {doc.lines.map((line, index) => <p key={index}>{line}</p>)}
      </article>
    </section>
  );
}

function selectedScript(open, exemplars, voiceStyles) {
  const key = String(open || "");
  if (key.startsWith("exemplar:")) {
    const item = exemplars.find((entry) => entry.id === key.slice("exemplar:".length));
    if (!item) return null;
    return {
      kind: "exemplar",
      id: item.id,
      title: item.title,
      lines: [`${item.category} · 原脚本留在库里，生成时不直接使用`, item.script],
    };
  }
  if (key.startsWith("style:")) {
    const item = key.slice("style:".length);
    const text = String(voiceStyles?.[item]?.text || "").trim();
    if (!text) return null;
    return { kind: "style", title: `${item}写法`, lines: text.split("\n").filter((line) => line.trim()) };
  }
  return null;
}

function titleFromScript(script) {
  const compact = String(script || "").replace(/[！!~～。，,.、？?；;：:\s]/g, "");
  return compact.slice(0, 14) || "未命名";
}
