import { useEffect, useRef, useState } from "react";
import { askConfirm } from "../confirm.jsx";
import { compressPickImage } from "../../../shared/pick-image.js";
import { PICK_CRITERIA, renderPickHtml } from "../../../shared/pick-product.js";
import { applyPickResult, findLoopItem, normalizeLoopItems, upsertLoopItem } from "../../../shared/loop.js";
import { persistSnapshotPatch } from "../persist.js";
import { usePasteImages } from "../paste-image.js";
import { ShotPreview } from "../shot-preview.jsx";

export function PickPage({ client, session, payload, snapshot, setSnapshot, whenSnapshot, notify, itemId = "" }) {
  const settings = payload.settings || {};
  const items = normalizeLoopItems(payload.loopItems);
  const linked = itemId ? findLoopItem(items, itemId) : null;
  const [niche, setNiche] = useState(linked?.category || (settings.defaultNiche === "饮品" ? "饮品" : "零食"));
  const touched = useRef(false);

  useEffect(() => {
    if (linked?.category) {
      setNiche(linked.category);
      return;
    }
    if (touched.current || !payload.settings) return;
    setNiche(payload.settings.defaultNiche === "饮品" ? "饮品" : "零食");
  }, [payload, linked?.category]);
  const [criteria, setCriteria] = useState(PICK_CRITERIA.map((item) => item.id));
  const [shots, setShots] = useState([]);
  const [preview, setPreview] = useState("");
  const [html, setHtml] = useState("");
  const [result, setResult] = useState(null);
  const [note, setNote] = useState(linked ? `正在评「${linked.name}」。一次评一个品。` : "一次评一个零食或饮品。只按勾上的标准打分。");
  const [busy, setBusy] = useState(false);

  async function addFiles(list) {
    const room = 6 - shots.length;
    const files = [...list].filter((file) => String(file?.type || "").startsWith("image/")).slice(0, room);
    if (!files.length) return;
    const next = [...shots];
    try {
      for (const file of files) {
        next.push({ url: await compressPickImage(file) });
      }
      setShots(next);
      setNote(`已选 ${next.length} 张。`);
    } catch (error) {
      setNote(error.message || "这张图读不了");
    }
  }

  usePasteImages(addFiles);

  function toggle(id) {
    setCriteria((current) => (current.includes(id) ? current.filter((item) => item !== id) : [...current, id]));
  }

  async function submit() {
    if (!shots.length) {
      setNote("先添加这个品的截图。");
      return;
    }
    if (!criteria.length) {
      setNote("至少选一条打分标准。");
      return;
    }
    setBusy(true);
    setHtml("");
    setResult(null);
    setNote("正在识图…");
    try {
      const data = await client.request("/v1/pick", {
        method: "POST",
        token: session.current.accessToken,
        body: { images: shots.map((shot) => shot.url), niche: niche.trim(), criteria },
      });
      setHtml(renderPickHtml(data.result));
      setResult(data.result || null);
      setNote(data.result?.status === "incomplete" ? "信息不够，先别打分。" : "打分完成。可以带的留下，进入申样。");
    } catch (error) {
      setNote(error.message || "选品失败");
    } finally {
      setBusy(false);
    }
  }

  async function keepResult() {
    if (!result) return;
    setBusy(true);
    try {
      const base = linked || {
        name: result.productName || "未命名商品",
        category: niche,
        source: "pick",
        status: "candidate",
      };
      const nextItem = applyPickResult(base, result);
      await persistSnapshotPatch({
        client,
        session,
        snapshot,
        whenSnapshot,
        setSnapshot,
        patch: { loopItems: upsertLoopItem(items, nextItem) },
      });
      notify?.(nextItem.pick?.verdict === "可以带" ? "已留下，下一步申样" : "已记下打分，这个品先不要拍");
      location.hash = "today";
    } catch (error) {
      setNote(error.message || "没保存上");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="stack">
      <section className="sheet">
        {linked ? <p className="hint">候选：{linked.name}。请上传这个品的商品页截图。</p> : null}
        {note ? <p className="status">{note}</p> : null}
        <div className="seg" role="group" aria-label="品类">
          {["零食", "饮品"].map((item) => (
            <button
              key={item}
              type="button"
              aria-pressed={(niche === "饮品" ? "饮品" : "零食") === item}
              onClick={() => { touched.current = true; setNiche(item); }}
            >
              {item}
            </button>
          ))}
        </div>
        <details className="fold">
          <summary>
            <span className="fold-title">打分标准</span>
            <span className="fold-meta">已选 {criteria.length}/{PICK_CRITERIA.length}</span>
          </summary>
          <div className="fold-body">
            {PICK_CRITERIA.map((item) => (
              <label className="check" key={item.id}>
                <input type="checkbox" checked={criteria.includes(item.id)} onChange={() => toggle(item.id)} />
                <span>
                  <b>{item.title}</b>
                  <small>{item.max} 分 · {item.hint}</small>
                </span>
              </label>
            ))}
          </div>
        </details>
        <p className="hint">也可以直接粘贴图片。</p>
        <label className="file-btn upload-btn">
          添加截图
          <input type="file" accept="image/*" multiple hidden onChange={(event) => { addFiles(event.target.files); event.target.value = ""; }} />
        </label>
        <div className="shots">
          {shots.map((shot, index) => (
            <figure key={shot.url.slice(0, 48) + index}>
              <img src={shot.url} alt={`截图 ${index + 1}`} onClick={() => setPreview(shot.url)} />
              <button type="button" onClick={async () => { if (!(await askConfirm("确定去掉这张图？"))) return; setShots(shots.filter((_, i) => i !== index)); }}>去掉</button>
            </figure>
          ))}
        </div>
        <ShotPreview url={preview} onClose={() => setPreview("")} />
        <button className="primary" type="button" disabled={busy} onClick={submit}>{busy ? "正在识图…" : "识别并打分"}</button>
        {result ? <button className="secondary" type="button" disabled={busy} onClick={keepResult}>留下这个品</button> : null}
      </section>
      {html ? <section className="panel" dangerouslySetInnerHTML={{ __html: html }} /> : null}
    </div>
  );
}
