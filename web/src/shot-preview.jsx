import { useEffect } from "react";

export function ShotPreview({ url, onClose }) {
  useEffect(() => {
    if (!url) return undefined;
    function onKey(event) {
      if (event.key === "Escape") onClose?.();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [url, onClose]);

  if (!url) return null;
  return (
    <div className="shot-preview" role="dialog" aria-label="截图预览" onClick={onClose}>
      <img src={url} alt="截图预览" onClick={(event) => event.stopPropagation()} />
    </div>
  );
}
