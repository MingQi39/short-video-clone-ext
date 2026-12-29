import { useState } from "react";
import { askConfirm } from "../confirm.jsx";
import { compressPickImage } from "../../../shared/pick-image.js";
import { usePasteImages } from "../paste-image.js";
import { ShotPreview } from "../shot-preview.jsx";
import {
  SAMPLE_CHECKS,
  addCandidatesFromScan,
  applyDecision,
  applySample,
  dailyBoard,
  findLoopItem,
  normalizeLoopItems,
  pickPassed,
  shootBlockReason,
  statusLabel,
  suggestDecision,
  upsertLoopItem,
} from "../../../shared/loop.js";
import { persistSnapshotPatch } from "../persist.js";

const GROUPS = [
  { id: "score", title: "待打分" },
  { id: "sample", title: "待申样自测" },
  { id: "shoot", title: "待拍摄发布" },
  { id: "wait", title: "测试中" },
  { id: "review", title: "该复盘" },
  { id: "decide", title: "待三选一" },
  { id: "amplify", title: "同品再拍" },
];
const INTRO = "先截榜单或对标主页，识图后放进候选。打分、申样、复盘都从这里接着做。";

export function TodayPage({ client, session, payload, snapshot, setSnapshot, whenSnapshot, notify }) {
  const settings = payload.settings || {};
  const items = normalizeLoopItems(payload.loopItems);
  const reviews = Array.isArray(payload.postReviews) ? payload.postReviews : [];
  const board = dailyBoard(items, { today: new Date().toISOString().slice(0, 10) });
  const [niche, setNiche] = useState(settings.defaultNiche === "饮品" ? "饮品" : "零食");
  const [kind, setKind] = useState("rank");
  const [shots, setShots] = useState([]);
  const [preview, setPreview] = useState("");
  const [found, setFound] = useState([]);
  const [manual, setManual] = useState("");
  const [openId, setOpenId] = useState("");
  const [note, setNote] = useState(INTRO);
  const [busy, setBusy] = useState(false);
  const open = openId ? findLoopItem(items, openId) : null;

  async function saveItems(nextItems) {
    await persistSnapshotPatch({
      client,
      session,
      snapshot,
      whenSnapshot,
      setSnapshot,
      patch: { loopItems: nextItems },
    });
  }

  async function addFiles(list) {
    const room = 6 - shots.length;
    const files = [...list].filter((file) => String(file?.type || "").startsWith("image/")).slice(0, room);
    if (!files.length) return;
    const next = [...shots];
    try {
      for (const file of files) next.push({ url: await compressPickImage(file) });
      setShots(next);
    } catch (error) {
      setNote(error.message || "这张图读不了");
    }
  }

  usePasteImages(addFiles, !open);

  async function scan() {
    if (!shots.length) {
      setNote("先添加榜单或对标截图。");
      return;
    }
    setBusy(true);
    setNote("正在识图…");
    try {
      const data = await client.request("/v1/rank-scan", {
        method: "POST",
        token: session.current.accessToken,
        body: { images: shots.map((shot) => shot.url), kind, niche },
      });
      setFound(data.result?.products || []);
      setNote(`认出 ${data.result?.products?.length || 0} 个品，确认后加入候选。`);
    } catch (error) {
      setNote(error.message || "识图失败");
    } finally {
      setBusy(false);
    }
  }

  async function keepFound() {
    if (!found.length) return;
    setBusy(true);
    try {
      const next = addCandidatesFromScan(items, found, { source: kind, category: niche });
      await saveItems(next.items);
      setFound([]);
      setShots([]);
      setNote(next.added.length ? `已加入 ${next.added.length} 个候选。` : "这些品已经在清单里。");
      notify?.("已写入候选");
    } catch (error) {
      setNote(error.message || "没保存上");
    } finally {
      setBusy(false);
    }
  }

  async function addManual() {
    const name = manual.trim();
    if (!name) {
      setNote("先写商品名。");
      return;
    }
    setBusy(true);
    try {
      const next = addCandidatesFromScan(items, [{ name }], { source: "manual", category: niche });
      await saveItems(next.items);
      setManual("");
      setNote(next.added.length ? "已加入候选。" : "这个品已经在清单里。");
    } catch (error) {
      setNote(error.message || "没保存上");
    } finally {
      setBusy(false);
    }
  }

  async function saveSample(item, sample) {
    setBusy(true);
    try {
      await saveItems(upsertLoopItem(items, applySample(item, sample)));
      notify?.("申样进度已记下");
    } catch (error) {
      setNote(error.message || "没保存上");
    } finally {
      setBusy(false);
    }
  }

  async function decide(item, decision) {
    const review = reviews.find((row) => row.id === item.reviewId);
    const suggested = suggestDecision(review?.metrics || {});
    const reason = decision === suggested.decision ? suggested.reason : statusLabel({ ...item, decision });
    setBusy(true);
    try {
      await saveItems(upsertLoopItem(items, applyDecision(item, decision, reason)));
      notify?.("已记下这次选择");
      if (decision !== "drop") location.hash = `desk/item/${encodeURIComponent(item.id)}`;
    } catch (error) {
      setNote(error.message || "没保存上");
    } finally {
      setBusy(false);
    }
  }

  async function dropItem(item) {
    if (!(await askConfirm(`确定放弃「${item.name}」？`))) return;
    setBusy(true);
    try {
      await saveItems(upsertLoopItem(items, applyDecision(item, "drop", "手动放弃")));
      setOpenId("");
    } catch (error) {
      setNote(error.message || "没保存上");
    } finally {
      setBusy(false);
    }
  }

  if (open) {
    const review = reviews.find((row) => row.id === open.reviewId);
    const suggested = suggestDecision(review?.metrics || {});
    return (
      <div className="stack">
        <button type="button" className="text-btn" onClick={() => setOpenId("")}>返回今日</button>
        {note && note !== INTRO ? <p className="status">{note}</p> : null}
        <section className="sheet">
          <div className="loop-head">
            <div>
              <h2 className="section-title">{open.name}</h2>
              <p className="hint">{open.category}{open.sourceNote ? ` · ${open.sourceNote}` : ""}</p>
            </div>
            <span className="badge">{statusLabel(open)}</span>
          </div>
          {open.pick ? <p>选品：{open.pick.verdict || "信息不够"}{open.pick.score != null ? ` · ${open.pick.score}/${open.pick.maxScore || ""}` : ""}</p> : <p className="hint">还没打分。先打分，结论是可以带，再申样拍摄。</p>}
          {!pickPassed(open) ? <p className="hint">还没通过选品，先不要进入拍摄。</p> : null}
          <div className="row-actions">
            <button type="button" className="primary" onClick={() => { location.hash = `pick/item/${encodeURIComponent(open.id)}`; }}>去打分</button>
            <button
              type="button"
              className="secondary"
              onClick={() => {
                const reason = shootBlockReason(open);
                if (reason) {
                  setNote(reason);
                  return;
                }
                location.hash = `desk/item/${encodeURIComponent(open.id)}`;
              }}
            >去写脚本</button>
            {open.planId ? <button type="button" className="secondary" onClick={() => { location.hash = `plan/${encodeURIComponent(open.planId)}`; }}>看脚本</button> : null}
            {open.status === "review" || open.status === "testing" || board.groups.review.some((item) => item.id === open.id) ? (
              <button type="button" className="secondary" onClick={() => { location.hash = open.planId ? `analyze-plan/${encodeURIComponent(open.planId)}` : "reviews"; }}>去复盘</button>
            ) : null}
          </div>
        </section>
        <section className="sheet">
          <h2 className="section-title">申样自测</h2>
          <p className="hint">打分结论是可以带，并且三步都勾上，才能写脚本。拍摄必须用寄样方的链接。</p>
          {SAMPLE_CHECKS.map((check) => (
            <label className="check" key={check.id}>
              <input
                type="checkbox"
                checked={open.sample?.[check.id] === true}
                disabled={busy}
                onChange={(event) => saveSample(open, { ...open.sample, [check.id]: event.target.checked })}
              />
              <span>{check.label}</span>
            </label>
          ))}
        </section>
        {review?.analysis || open.reviewId ? (
          <section className="sheet">
            <h2 className="section-title">复盘三选一</h2>
            <p>{suggested.reason}</p>
            {review?.analysis?.verdict ? <p className="hint">{review.analysis.verdict}</p> : null}
            <div className="row-actions">
              <button type="button" className="primary" disabled={busy} onClick={() => decide(open, "amplify")}>同品放大</button>
              <button type="button" className="secondary" disabled={busy} onClick={() => decide(open, "reshoot")}>换开头再拍</button>
              <button type="button" className="text-btn" disabled={busy} onClick={() => decide(open, "drop")}>放弃这个品</button>
            </div>
          </section>
        ) : null}
        <button type="button" className="text-btn danger-text" onClick={() => dropItem(open)}>放弃这个品</button>
      </div>
    );
  }

  const visibleGroups = GROUPS.filter((group) => board.groups[group.id].length);
  const openCount = visibleGroups.reduce((sum, group) => sum + board.groups[group.id].length, 0);

  return (
    <div className="stack today-page">
      {note ? <p className="status">{note}</p> : null}
      <div className="today-split">
      <section className="sheet board-sheet">
        <div className="loop-head">
          <h2 className="section-title">今日待办</h2>
          <span className="hint">{openCount ? `${openCount} 个` : "-"}</span>
        </div>
        {!visibleGroups.length ? <p className="hint">-</p> : null}
        {visibleGroups.map((group) => (
          <div key={group.id} className="board-group">
            <h3 className="board-label">{group.title}<span>{board.groups[group.id].length}</span></h3>
            <div className="loop-list">
              {board.groups[group.id].map((item) => (
                <button key={item.id} type="button" className="loop-row" onClick={() => setOpenId(item.id)}>
                  <span className="loop-row-main">
                    <strong>{item.name}</strong>
                    <span className="hint">{item.category}</span>
                  </span>
                  <span className="badge">{statusLabel(item)}</span>
                </button>
              ))}
            </div>
          </div>
        ))}
      </section>
      <section className="sheet">
        <h2 className="section-title">从榜单或对标找品</h2>
        <p className="hint">用罗盘、热点宝或对标主页截图。工具只识图，不爬后台。视频榜单看关联商品。也可以直接粘贴图片。</p>
        <div className="seg-row">
          <div className="seg" role="group" aria-label="品类">
            {["零食", "饮品"].map((item) => (
              <button key={item} type="button" aria-pressed={niche === item} onClick={() => setNiche(item)}>{item}</button>
            ))}
          </div>
          <div className="seg" role="group" aria-label="截图来源">
            <button type="button" aria-pressed={kind === "rank"} onClick={() => setKind("rank")}>榜单 / 热销</button>
            <button type="button" aria-pressed={kind === "peer"} onClick={() => setKind("peer")}>对标账号</button>
          </div>
        </div>
        <label className="file-btn upload-btn">
          添加截图
          <input type="file" accept="image/*" multiple hidden onChange={(event) => { addFiles(event.target.files); event.target.value = ""; }} />
        </label>
        <div className="shots">
          {shots.map((shot, index) => (
            <figure key={shot.url.slice(0, 48) + index}>
              <img src={shot.url} alt={`截图 ${index + 1}`} onClick={() => setPreview(shot.url)} />
              <button type="button" onClick={() => setShots(shots.filter((_, i) => i !== index))}>去掉</button>
            </figure>
          ))}
        </div>
        <ShotPreview url={preview} onClose={() => setPreview("")} />
        <button className="primary" type="button" disabled={busy} onClick={scan}>{busy && shots.length ? "正在识图…" : "识别候选品"}</button>
        {found.length ? (
          <div className="found-list">
            <ul className="plain">
              {found.map((item) => (
                <li key={item.name}>{item.name}{item.salesText ? ` · ${item.salesText}` : ""}{item.hook ? ` · ${item.hook}` : ""}</li>
              ))}
            </ul>
            <button type="button" className="secondary" disabled={busy} onClick={keepFound}>全部加入候选</button>
          </div>
        ) : null}
        <div className="inline-add">
          <input type="text" value={manual} maxLength={40} placeholder="手动加一个品" aria-label="手动加一个品" onChange={(event) => setManual(event.target.value)} />
          <button type="button" className="secondary" disabled={busy} onClick={addManual}>加入候选</button>
        </div>
      </section>
      </div>
    </div>
  );
}
