import { useEffect, useState } from "react";

let openConfirm = null;

/** 用页面里的确认弹窗代替浏览器自带的 confirm。 */
export function askConfirm(message, options = {}) {
  const text = String(message || "").trim();
  const splitAt = text.indexOf("？");
  const title = splitAt >= 0 ? text.slice(0, splitAt + 1) : text || "请确认";
  const description = splitAt >= 0 ? text.slice(splitAt + 1).trim() : "";
  const request = {
    title,
    description,
    confirmText: options.confirmText || (options.danger === false ? "确定" : "确认删除"),
    cancelText: options.cancelText || "取消",
    danger: options.danger !== false,
  };
  if (!openConfirm) return Promise.resolve(window.confirm(text));
  return openConfirm(request);
}

export function ConfirmHost() {
  const [request, setRequest] = useState(null);

  useEffect(() => {
    openConfirm = (next) =>
      new Promise((resolve) => {
        setRequest({ ...next, resolve });
      });
    return () => {
      openConfirm = null;
    };
  }, []);

  useEffect(() => {
    if (!request) return undefined;
    function onKey(event) {
      if (event.key === "Escape") finish(false);
      if (event.key === "Enter") finish(true);
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [request]);

  function finish(ok) {
    const current = request;
    setRequest(null);
    current?.resolve(ok);
  }

  if (!request) return null;
  return (
    <div className="confirm-layer" onClick={() => finish(false)}>
      <section
        className="confirm-card"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="confirm-title"
        aria-describedby={request.description ? "confirm-desc" : undefined}
        onClick={(event) => event.stopPropagation()}
      >
        <h2 id="confirm-title" className="confirm-title">{request.title}</h2>
        {request.description ? <p id="confirm-desc" className="confirm-desc">{request.description}</p> : null}
        <div className="confirm-actions">
          <button type="button" className="confirm-cancel" onClick={() => finish(false)}>{request.cancelText}</button>
          <button type="button" className={request.danger ? "confirm-ok is-danger" : "confirm-ok"} onClick={() => finish(true)}>
            {request.confirmText}
          </button>
        </div>
      </section>
    </div>
  );
}
