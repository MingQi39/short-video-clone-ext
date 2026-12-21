import { useEffect, useRef, useState } from "react";
import { askConfirm } from "../confirm.jsx";
import { snapshotPayload } from "../../../shared/experience.js";
import { compressPickImage } from "../../../shared/pick-image.js";
import {
  cleanCaptionBatch,
  displayTopics,
  mergeExemplars,
  updateExemplarPublishMeta,
  voiceStylePlan,
} from "../../../shared/exemplars.js";

export function ScriptLibraryPage({ client, session, snapshot, setSnapshot, whenSnapshot, notify }) {
  const [track, setTrack] = useState("零食");
  const [pasting, setPasting] = useState(false);
  const [draft, setDraft] = useState("");
  const [postTitle, setPostTitle] = useState("");
  const [brief, setBrief] = useState("");
  const [topics, setTopics] = useState("");
  const [shot, setShot] = useState("");
  const [recognizing, setRecognizing] = useState(false);
  const [recognizeNote, setRecognizeNote] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState("");
  const exemplars = Array.isArray(snapshot?.payload?.exemplars) ? snapshot.payload.exemplars : [];
  const voiceStyles = snapshot?.payload?.voiceStyles && typeof snapshot.payload.voiceStyles === "object" ? snapshot.payload.voiceStyles : {};
  const visibleExemplars = exemplars.filter((item) => item.category === track);
  const current = selectedScript(open, exemplars, voiceStyles);
  const exemplarIds = visibleExemplars.map((item) => `exemplar:${item.id}`);
  const libraryChanged = ["零食", "饮品"].some((item) => voiceStylePlan({
    form: "voice",
    category: item,
    exemplars,
    voiceStyles,
  }).action !== "keep");

  const pasteBox = useRef(null);

  useEffect(() => {
    if (!pasting) return undefined;
    function onKey(event) {
      if (event.key === "Escape" && !busy) setPasting(false);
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
  }, [pasting, busy]);


  async function recognizeShot(file) {
    if (!file || busy || recognizing) return;
    setRecognizing(true);
    setRecognizeNote("正在识别标题、简介和话题…");
    setPostTitle("");
    setBrief("");
    setTopics("");
    try {
      const url = await compressPickImage(file);
      setShot(url);
      const data = await client.request("/v1/caption-meta", {
        method: "POST",
        token: session.current.accessToken,
        body: { images: [url] },
      });
      const result = data.result || {};
      setPostTitle(String(result.postTitle || ""));
      setBrief(String(result.brief || ""));
      setTopics(String(result.topics || ""));
      const got = [result.postTitle, result.brief, result.topics].some((item) => String(item || "").trim());
      setRecognizeNote(got ? "已识别。保存时会和字幕一起存下。" : "图里没有认出标题、简介或话题，可以只存字幕。");
    } catch (error) {
      setRecognizeNote(error.message || "这张图没识别出来");
    } finally {
      setRecognizing(false);
    }
  }

  async function savePasted() {
    if (busy || recognizing) return;
    const { items } = cleanCaptionBatch([{
      name: postTitle.trim() || "粘贴",
      text: draft,
      postTitle,
      brief,
      topics,
    }]);
    if (!items.length) {
      setNote("贴进来的字幕里没有可用的口播");
      return;
    }
    setBusy(true);
    setNote("");
    try {
      const currentSnap = snapshot || (await whenSnapshot?.());
      const base = currentSnap?.payload && typeof currentSnap.payload === "object" ? currentSnap.payload : {};
      const titled = items.map((item) => ({
        ...item,
        title: postTitle.trim() ? postTitle.trim().slice(0, 40) : titleFromScript(item.script),
        postTitle: postTitle.trim(),
        brief: brief.trim(),
        topics: topics.trim(),
      }));
      const nextExemplars = mergeExemplars(base.exemplars, titled, { category: track });
      await saveLibrary(currentSnap, { exemplars: nextExemplars });
      setDraft("");
      setPostTitle("");
      setBrief("");
      setTopics("");
      setShot("");
      setRecognizeNote("");
      setPasting(false);
      setOpen(nextExemplars[0]?.id ? `exemplar:${nextExemplars[0].id}` : "");
      setNote("已保存。下次生成口播时会按最新脚本库重收写法。");
      notify?.("已保存");
    } catch (error) {
      setNote(error.message || "没存上");
    } finally {
      setBusy(false);
    }
  }

  async function removeExemplar(id) {
    if (!id || busy) return;
    if (!(await askConfirm("确定删除这条脚本？删除后不能恢复。"))) return;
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

  async function saveMeta(id, patch) {
    if (!id || busy) return;
    setBusy(true);
    setNote("");
    try {
      const currentSnap = snapshot || (await whenSnapshot?.());
      const base = currentSnap?.payload && typeof currentSnap.payload === "object" ? currentSnap.payload : {};
      const updated = updateExemplarPublishMeta(base.exemplars, id, patch);
      if (!updated.found) throw new Error("这条不在了");
      await saveLibrary(currentSnap, { exemplars: updated.list });
      setNote("已保存标题、简介、话题");
      notify?.("已保存");
    } catch (error) {
      setNote(error.message || "没存上");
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

  const exemplarIndex = current?.kind === "exemplar" ? exemplarIds.indexOf(`exemplar:${current.id}`) : -1;

  return (
    <div className={`file-browser${current ? " reading" : ""}`}>
      <aside className="file-tree">
        {note ? <p className="status">{note}</p> : null}
        <div className="tree-field">
          <select aria-label="脚本品类" value={track} onChange={(event) => {
            const next = event.target.value;
            setTrack(next);
            if (current?.kind === "exemplar" && current.category !== next) setOpen("");
            if (current?.kind === "style" && current.category !== next) setOpen("");
          }}>
            <option value="零食">零食</option>
            <option value="饮品">饮品</option>
          </select>
          <button type="button" className="file-btn tree-upload" disabled={busy} onClick={() => { setNote(""); setDraft(""); setPostTitle(""); setBrief(""); setTopics(""); setShot(""); setRecognizeNote(""); setPasting(true); }}>
            上传字幕
          </button>
        </div>
        <p className="file-empty">
          {!exemplars.length ? "把字幕贴进来。时间轴会去掉，只留口播。" : visibleExemplars.length ? `已有 ${visibleExemplars.length} 条` : `还没有${track}字幕`}
          {libraryChanged ? " 脚本库有更新，下次生成口播时重收写法。" : ""}
        </p>
        {["零食", "饮品"].filter((item) => item === track).map((item) => voiceStyles[item]?.text ? (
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
        {visibleExemplars.map((item) => (
          <button
            key={item.id}
            type="button"
            className="file-row"
            aria-current={open === `exemplar:${item.id}` ? "true" : undefined}
            onClick={() => setOpen(`exemplar:${item.id}`)}
          >
            {item.category} · {item.postTitle || item.title}
          </button>
        ))}
      </aside>
      <ScriptView
        doc={current}
        busy={busy}
        onBack={() => setOpen("")}
        onDelete={current?.kind === "exemplar" ? () => removeExemplar(current.id) : undefined}
        onPrev={exemplarIndex > 0 ? () => setOpen(exemplarIds[exemplarIndex - 1]) : undefined}
        onNext={exemplarIndex >= 0 && exemplarIndex < exemplarIds.length - 1 ? () => setOpen(exemplarIds[exemplarIndex + 1]) : undefined}
        onSaveMeta={current?.kind === "exemplar" ? (patch) => saveMeta(current.id, patch) : undefined}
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
            <div className="paste-handle" aria-hidden="true" />
            <header className="paste-head">
              <h2 className="section-title">上传字幕</h2>
              <button type="button" className="text-btn" disabled={busy} onClick={() => setPasting(false)}>关闭</button>
            </header>
            <p className="hint">先上传发布页截图，识别标题、简介和话题。再贴字幕，时间轴会去掉，只留口播。保存时一起存下。</p>
            <label className="file-btn">
              {shot ? "换一张图片" : "上传图片"}
              <input
                type="file"
                accept="image/*"
                hidden
                disabled={busy || recognizing}
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  event.target.value = "";
                  if (file) recognizeShot(file);
                }}
              />
            </label>
            {shot ? <img className="caption-shot" src={shot} alt="发布页截图" /> : null}
            {recognizeNote ? <p className="hint">{recognizeNote}</p> : null}
            {postTitle || brief || topics ? (
              <div className="caption-meta">
                <p>标题：{postTitle || "无"}</p>
                <p>简介：{brief || "无"}</p>
                <p>话题：{displayTopics(topics) || "无"}</p>
              </div>
            ) : null}
            <textarea
              ref={pasteBox}
              aria-label="字幕"
              value={draft}
              placeholder="贴在这里"
              onChange={(event) => setDraft(event.target.value)}
            />
            <div className="paste-actions">
              <button type="submit" className="primary" disabled={busy || recognizing}>{busy ? "正在保存…" : "保存"}</button>
              <button type="button" className="secondary" disabled={busy} onClick={() => setPasting(false)}>取消</button>
            </div>
          </form>
        </div>
      ) : null}
    </div>
  );
}

function ScriptView({ doc, busy, onBack, onDelete, onPrev, onNext, onSaveMeta }) {
  const [postTitle, setPostTitle] = useState("");
  const [brief, setBrief] = useState("");
  const [topics, setTopics] = useState("");
  useEffect(() => {
    setPostTitle(String(doc?.postTitle || ""));
    setBrief(String(doc?.brief || ""));
    setTopics(displayTopics(doc?.topics));
  }, [doc?.id, doc?.postTitle, doc?.brief, doc?.topics]);
  if (!doc) return <div className="file-view" />;
  return (
    <section className="file-view">
      <header className="file-bar">
        <button type="button" className="text-btn file-back" onClick={onBack}>返回</button>
        <b className="file-name">{doc.title}</b>
        <span className="file-nav">
          <button type="button" className="text-btn" disabled={!onPrev} onClick={onPrev}>上一条</button>
          <button type="button" className="text-btn" disabled={!onNext} onClick={onNext}>下一条</button>
        </span>
        {onDelete ? <button type="button" className="text-btn file-copy" disabled={busy} onClick={onDelete}>删除</button> : null}
      </header>
      <article className="md-doc">
        <h1>{doc.title}</h1>
        {doc.lines.map((line, index) => <p key={index}>{line}</p>)}
        {doc.kind === "exemplar" && onSaveMeta ? (
          <form
            className="sheet"
            onSubmit={(event) => {
              event.preventDefault();
              onSaveMeta({ postTitle, brief, topics });
            }}
          >
            <h2 className="section-title">发布信息</h2>
            <p className="hint">选填。没有可留空，以后再补。收写法时带上的会一起分析。</p>
            <label className="field">
              标题
              <input value={postTitle} maxLength={80} onChange={(event) => setPostTitle(event.target.value)} />
            </label>
            <label className="field">
              简介
              <textarea value={brief} rows={3} onChange={(event) => setBrief(event.target.value)} />
            </label>
            <label className="field">
              话题
              <input value={topics} maxLength={200} onChange={(event) => setTopics(event.target.value)} />
            </label>
            <button type="submit" className="primary" disabled={busy}>{busy ? "保存中…" : "保存发布信息"}</button>
          </form>
        ) : null}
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
      category: item.category,
      title: item.postTitle || item.title,
      postTitle: item.postTitle || "",
      brief: item.brief || "",
      topics: item.topics || "",
      lines: [`${item.category} · 原脚本留在库里，生成时不直接使用`, item.script],
    };
  }
  if (key.startsWith("style:")) {
    const item = key.slice("style:".length);
    const text = String(voiceStyles?.[item]?.text || "").trim();
    if (!text) return null;
    return { kind: "style", category: item, title: `${item}写法`, lines: text.split("\n").filter((line) => line.trim()) };
  }
  return null;
}

function titleFromScript(script) {
  const compact = String(script || "").replace(/[！!~～。，,.、？?；;：:\s]/g, "");
  return compact.slice(0, 14) || "未命名";
}
