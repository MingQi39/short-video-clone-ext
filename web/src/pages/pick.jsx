import { useEffect, useRef, useState } from "react";
import { askConfirm } from "../confirm.jsx";
import { compressPickImage } from "../../../shared/pick-image.js";
import { PICK_CRITERIA, renderPickHtml } from "../../../shared/pick-product.js";

export function PickPage({ client, session, payload }) {
  const settings = payload.settings || {};
  const [niche, setNiche] = useState(settings.defaultNiche === "饮品" ? "饮品" : "零食");
  const touched = useRef(false);

  useEffect(() => {
    if (touched.current || !payload.settings) return;
    setNiche(payload.settings.defaultNiche === "饮品" ? "饮品" : "零食");
  }, [payload]);
  const [criteria, setCriteria] = useState(PICK_CRITERIA.map((item) => item.id));
  const [shots, setShots] = useState([]);
  const [html, setHtml] = useState("");
  const [note, setNote] = useState("一次评一个零食或饮品。只按勾上的标准打分。");
  const [busy, setBusy] = useState(false);

  async function addFiles(list) {
    const room = 6 - shots.length;
    const next = [...shots];
    for (const file of [...list].slice(0, room)) {
      next.push({ url: await compressPickImage(file) });
    }
    setShots(next);
    setNote(next.length ? `已选 ${next.length} 张。` : note);
  }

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
    setNote("正在识图…");
    try {
      const data = await client.request("/v1/pick", {
        method: "POST",
        token: session.current.accessToken,
        body: { images: shots.map((shot) => shot.url), niche: niche.trim(), criteria },
      });
      setHtml(renderPickHtml(data.result));
      setNote(data.result?.status === "incomplete" ? "信息不够，先别打分。" : "打分完成。");
    } catch (error) {
      setNote(error.message || "选品失败");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="stack">
      <section className="sheet">
        {note ? <p className="status">{note}</p> : null}
        <label className="field">
          品类
          <select value={niche === "饮品" ? "饮品" : "零食"} onChange={(event) => { touched.current = true; setNiche(event.target.value); }}>
            <option value="零食">零食</option>
            <option value="饮品">饮品</option>
          </select>
        </label>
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
        <label className="file-btn">
          添加截图
          <input type="file" accept="image/*" multiple hidden onChange={(event) => { addFiles(event.target.files); event.target.value = ""; }} />
        </label>
        <div className="shots">
          {shots.map((shot, index) => (
            <figure key={shot.url.slice(0, 48) + index}>
              <img src={shot.url} alt={`截图 ${index + 1}`} />
              <button type="button" onClick={async () => { if (!(await askConfirm("确定去掉这张图？"))) return; setShots(shots.filter((_, i) => i !== index)); }}>去掉</button>
            </figure>
          ))}
        </div>
        <button className="primary" type="button" disabled={busy} onClick={submit}>{busy ? "正在识图…" : "识别并打分"}</button>
      </section>
      {html ? <section className="panel" dangerouslySetInnerHTML={{ __html: html }} /> : null}
    </div>
  );
}
