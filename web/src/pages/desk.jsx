import { useEffect, useRef, useState } from "react";
import { voiceFitText } from "../../../shared/desk-plan.js";
import { citationLabel } from "../../../shared/knowledge.js";
import { snapshotPayload } from "../../../shared/experience.js";

export function DeskPage({ client, session, payload, snapshot, setSnapshot, notify, whenSnapshot, onOpen }) {
  const settings = payload.settings || {};
  const [category, setCategory] = useState(settings.defaultNiche === "饮品" ? "饮品" : "零食");
  const [duration, setDuration] = useState(Number(settings.defaultDurationSec) === 15 ? "15" : "28");
  const touched = useRef(false);

  useEffect(() => {
    if (touched.current || !payload.settings) return;
    setCategory(payload.settings.defaultNiche === "饮品" ? "饮品" : "零食");
    setDuration(Number(payload.settings.defaultDurationSec) === 15 ? "15" : "28");
  }, [payload]);
  const [form, setForm] = useState("show");
  const [name, setName] = useState("");
  const [sellingPoint, setSellingPoint] = useState("");
  const [visibleFacts, setVisibleFacts] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const plans = Array.isArray(payload.deskPlans) ? payload.deskPlans : [];

  async function submit(event) {
    event.preventDefault();
    setBusy(true);
    setNote("正在生成…");
    try {
      const body = { category, durationSec: Number(duration), form, name: name.trim(), sellingPoint: sellingPoint.trim(), visibleFacts: visibleFacts.trim() };
      const data = await client.request("/v1/desk-plan", { method: "POST", token: session.current.accessToken, body });
      const nextPlan = {
        id: crypto.randomUUID(),
        savedAt: new Date().toISOString(),
        ...body,
        beats: data.result.beats,
        cover: data.result.cover,
        voice: data.result.voice,
        compliance: data.result.compliance,
        citations: data.result.citations,
      };
      const current = snapshot || (await whenSnapshot?.());
      const base = current?.payload && typeof current.payload === "object" ? current.payload : payload;
      const nextPayload = snapshotPayload(base, {
        deskPlans: [nextPlan, ...(Array.isArray(base.deskPlans) ? base.deskPlans : plans)].slice(0, 30),
      });
      const saved = await client.request("/v1/snapshot", {
        method: "PUT",
        token: session.current.accessToken,
        body: { revision: current?.revision, payload: nextPayload },
      });
      setSnapshot({ revision: saved.revision, updatedAt: saved.updatedAt, payload: nextPayload });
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
          <select value={category} onChange={(event) => { touched.current = true; setCategory(event.target.value); }}>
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
                  onChange={() => { touched.current = true; setDuration(String(sec)); }}
                />
                {sec} 秒
              </label>
            ))}
            <input
              className="seconds"
              inputMode="numeric"
              aria-label="时长秒数"
              value={duration}
              onChange={(event) => {
                touched.current = true;
                setDuration(event.target.value.replace(/\D/g, "").slice(0, 3));
              }}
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
        <button className="primary" disabled={busy}>{busy ? "正在生成…" : form === "voice" ? "生成配音和脚本" : "生成脚本和封面"}</button>
      </form>
      {plans.length ? (
        <section className="stack">
          <h2 className="section-title">最近的方案</h2>
          {plans.slice(0, 8).map((item) => (
            <button key={item.id} type="button" className="plan-row" onClick={() => onOpen?.(item.id)}>
              <strong>{item.name || "未命名"} · {item.form === "voice" ? "口播" : "只展示"} · {item.durationSec}秒</strong>
              <span className="hint">{item.cover?.line}</span>
            </button>
          ))}
        </section>
      ) : null}
    </div>
  );
}

export function PlanPage({ plan, notify }) {
  if (!plan) return <p className="status">这版不在了</p>;
  return (
    <article className="plan-page">
      <p className="plan-meta">{planMeta(plan)}</p>
      <PlanBody plan={plan} />
      <button type="button" className="secondary" onClick={() => copyPlan(plan, notify)}>复制这版</button>
    </article>
  );
}

function PlanBody({ plan }) {
  const voice = plan.form === "voice";
  const captions = !voice && (plan.beats || []).some((beat) => beat.caption);
  return (
    <>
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
