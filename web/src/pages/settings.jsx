import { useEffect, useRef, useState } from "react";
import { getProvider, inferProviderId, listProviders } from "../../../shared/providers.js";
import { applySettingsToPayload, normalizeWebSettings } from "../../../server/web/settings-edit.js";

const CUSTOM = "__custom__";

export function SettingsPage({ client, session, payload, snapshot, setSnapshot, whenSnapshot, onLogout, notify }) {
  const settings = payload.settings || {};
  const stored = String(settings.providerId || "").trim();
  const initialProvider = stored && getProvider(stored).id === stored ? stored : inferProviderId(settings.apiBaseUrl) || "deepseek";
  const [providerId, setProviderId] = useState(initialProvider);
  const [apiBaseUrl, setApiBaseUrl] = useState(settings.apiBaseUrl || "");
  const [apiKey, setApiKey] = useState(settings.apiKey || "");
  const [model, setModel] = useState(initialModel(initialProvider, settings.model));
  const [customModel, setCustomModel] = useState(knownModel(initialProvider, settings.model) ? "" : settings.model || "");
  const [niche, setNiche] = useState(settings.defaultNiche === "饮品" ? "饮品" : "零食");
  const [duration, setDuration] = useState(Number(settings.defaultDurationSec) === 15 ? "15" : "28");
  const [asrApiKey, setAsrApiKey] = useState(settings.asrApiKey || "");
  const [showKey, setShowKey] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const dirty = useRef(false);

  useEffect(() => {
    if (dirty.current || !payload.settings) return;
    const next = readSettings(payload.settings);
    setProviderId(next.providerId);
    setApiBaseUrl(next.apiBaseUrl);
    setApiKey(next.apiKey);
    setModel(next.model);
    setCustomModel(next.customModel);
    setNiche(next.niche);
    setDuration(next.duration);
    setAsrApiKey(next.asrApiKey);
  }, [payload]);

  const provider = getProvider(providerId);
  const models = provider.models || [];
  const modelLabel = model === CUSTOM ? customModel || "未填模型" : model;

  function markDirty() {
    dirty.current = true;
  }

  function chooseProvider(id) {
    markDirty();
    setProviderId(id);
    const next = getProvider(id);
    setModel(next.models?.[0]?.id || CUSTOM);
    if (id !== "custom") setApiBaseUrl(next.apiBaseUrl || "");
  }

  async function save(event) {
    event.preventDefault();
    const parsed = normalizeWebSettings(
      {
        providerId,
        apiBaseUrl,
        apiKey,
        model,
        customModel,
        defaultNiche: niche,
        defaultDurationSec: duration,
        asrApiKey,
      },
      getProvider
    );
    if (!parsed.ok) {
      setError(parsed.error);
      return;
    }
    setError("");
    setBusy(true);
    try {
      const current = snapshot || (await whenSnapshot?.());
      const nextPayload = applySettingsToPayload(current?.payload || payload, parsed.settings);
      const data = await client.request("/v1/snapshot", {
        method: "PUT",
        token: session.accessToken,
        body: { revision: current?.revision, payload: nextPayload },
      });
      dirty.current = false;
      setSnapshot({ revision: data.revision, updatedAt: data.updatedAt, payload: nextPayload });
      notify("已保存到云端");
    } catch (err) {
      setError(/revision conflict/i.test(String(err.message || "")) ? "云端刚被别的设备更新，请再保存一次" : err.message || "保存失败");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="stack" onSubmit={save}>
      <details className="fold">
        <summary>
          <span className="fold-title">桌拍默认</span>
          <span className="fold-meta">{niche} · {duration} 秒</span>
        </summary>
        <div className="fold-body">
          <div className="field">
            <span>默认品类</span>
            <div className="seg" role="group" aria-label="默认品类">
              {["零食", "饮品"].map((item) => (
                <button key={item} type="button" aria-pressed={niche === item} onClick={() => { markDirty(); setNiche(item); }}>{item}</button>
              ))}
            </div>
          </div>
          <div className="field">
            <span>默认时长</span>
            <div className="duration">
              {[15, 28].map((sec) => (
                <label className="radio" key={sec}>
                  <input
                    type="radio"
                    name="default-duration"
                    checked={Number(duration) === sec}
                    onChange={() => { markDirty(); setDuration(String(sec)); }}
                  />
                  {sec} 秒
                </label>
              ))}
              <input
                className="seconds"
                inputMode="numeric"
                aria-label="默认时长秒数"
                value={duration}
                onChange={(event) => { markDirty(); setDuration(event.target.value.replace(/\D/g, "").slice(0, 3)); }}
              />
              <span className="hint">秒</span>
            </div>
          </div>
        </div>
      </details>
      <details className="fold">
        <summary>
          <span className="fold-title">模型与 API</span>
          <span className="fold-meta">{String(apiKey || "").trim() ? `${provider.label} · ${modelLabel}` : "还没填对话 Key"}</span>
        </summary>
        <div className="fold-body">
          <label className="field">
            服务商
            <select value={providerId} onChange={(event) => { markDirty(); chooseProvider(event.target.value); }}>
              {listProviders().map((item) => (
                <option key={item.id} value={item.id}>{item.label}</option>
              ))}
            </select>
          </label>
          {provider.id === "custom" ? (
            <label className="field">
              API Base URL
              <input value={apiBaseUrl} onChange={(event) => { markDirty(); setApiBaseUrl(event.target.value); }} placeholder="https://api.example.com/v1" spellCheck={false} />
            </label>
          ) : null}
          <label className="field">
            对话模型
            <select value={models.some((item) => item.id === model) ? model : CUSTOM} onChange={(event) => { markDirty(); setModel(event.target.value); }}>
              {models.map((item) => (
                <option key={item.id} value={item.id}>{item.label}</option>
              ))}
              <option value={CUSTOM}>其他 / 手动输入…</option>
            </select>
          </label>
          {model === CUSTOM || !models.some((item) => item.id === model) ? (
            <label className="field">
              自定义模型 / 接入点 ID
              <input value={customModel} onChange={(event) => { markDirty(); setCustomModel(event.target.value); }} placeholder="例如 ep-xxxxxxxx" spellCheck={false} />
            </label>
          ) : null}
          <label className="field">
            对话 Key
            <input type={showKey ? "text" : "password"} value={apiKey} onChange={(event) => { markDirty(); setApiKey(event.target.value); }} autoComplete="off" spellCheck={false} />
          </label>
          <label className="field">
            豆包语音 Key
            <input type={showKey ? "text" : "password"} value={asrApiKey} onChange={(event) => { markDirty(); setAsrApiKey(event.target.value); }} autoComplete="off" spellCheck={false} />
          </label>
          <button type="button" className="ghost" onClick={() => setShowKey((value) => !value)}>{showKey ? "隐藏密钥" : "显示密钥"}</button>
        </div>
      </details>
      <details className="fold" open>
        <summary>
          <span className="fold-title">账号</span>
          <span className="fold-meta">{session.userName || "已登录"}</span>
        </summary>
        <div className="fold-body">
          <button type="button" className="secondary" onClick={onLogout}>退出登录</button>
        </div>
      </details>
      <div className="savebar">
        {error ? <p className="error">{error}</p> : null}
        <button className="primary" disabled={busy}>{busy ? "正在保存…" : "保存"}</button>
      </div>
    </form>
  );
}

function readSettings(settings) {
  const stored = String(settings.providerId || "").trim();
  const providerId = stored && getProvider(stored).id === stored ? stored : inferProviderId(settings.apiBaseUrl) || "deepseek";
  return {
    providerId,
    apiBaseUrl: settings.apiBaseUrl || "",
    apiKey: settings.apiKey || "",
    model: initialModel(providerId, settings.model),
    customModel: knownModel(providerId, settings.model) ? "" : settings.model || "",
    niche: settings.defaultNiche === "饮品" ? "饮品" : "零食",
    duration: Number(settings.defaultDurationSec) === 15 ? "15" : "28",
    asrApiKey: settings.asrApiKey || "",
  };
}

function knownModel(providerId, model) {
  return (getProvider(providerId).models || []).some((item) => item.id === model);
}

function initialModel(providerId, model) {
  if (knownModel(providerId, model)) return model;
  return model ? CUSTOM : getProvider(providerId).models?.[0]?.id || CUSTOM;
}
