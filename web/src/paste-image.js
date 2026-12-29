import { useEffect, useRef } from "react";

function isImageFile(file) {
  return Boolean(file && String(file.type || "").startsWith("image/"));
}

function fileKey(file) {
  return [file.name, file.size, file.type, file.lastModified].join(":");
}

export function imageFilesFromClipboard(clipboardData) {
  if (!clipboardData) return [];
  const out = [];
  const seen = new Set();
  function add(file) {
    if (!isImageFile(file)) return;
    const key = fileKey(file);
    if (seen.has(key)) return;
    seen.add(key);
    out.push(file);
  }
  const items = clipboardData.items ? Array.from(clipboardData.items) : [];
  for (const item of items) {
    if (item?.kind !== "file") continue;
    add(item.getAsFile?.());
  }
  if (!out.length && clipboardData.files) {
    for (const file of Array.from(clipboardData.files)) add(file);
  }
  return out;
}

function isTextField(target) {
  if (!target) return false;
  if (target.isContentEditable) return true;
  const tag = String(target.tagName || "").toUpperCase();
  if (tag === "TEXTAREA") return true;
  if (tag !== "INPUT") return false;
  const type = String(target.type || "text").toLowerCase();
  return !["button", "checkbox", "radio", "file", "submit", "reset", "hidden", "range", "color"].includes(type);
}

export function shouldTakePastedImages(event, files) {
  if (!files?.length) return false;
  if (!isTextField(event?.target)) return true;
  const text = String(event?.clipboardData?.getData?.("text/plain") || "").trim();
  if (!text) return true;
  if (/^image\.(png|jpe?g|webp|gif|bmp)$/i.test(text)) return true;
  return false;
}

export function usePasteImages(onImages, enabled = true) {
  const onImagesRef = useRef(onImages);
  onImagesRef.current = onImages;
  useEffect(() => {
    if (!enabled) return undefined;
    function onPaste(event) {
      const files = imageFilesFromClipboard(event.clipboardData);
      if (!shouldTakePastedImages(event, files)) return;
      event.preventDefault();
      onImagesRef.current?.(files);
    }
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, [enabled]);
}
