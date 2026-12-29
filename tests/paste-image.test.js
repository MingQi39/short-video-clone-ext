import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { imageFilesFromClipboard, shouldTakePastedImages } from "../web/src/paste-image.js";

function fileItem(file) {
  return {
    kind: "file",
    type: file.type,
    getAsFile: () => file,
  };
}

function textItem(text) {
  return {
    kind: "string",
    type: "text/plain",
    getAsFile: () => null,
    getAsString: (cb) => cb(text),
  };
}

describe("paste image files", () => {
  it("takes image files from clipboard items", () => {
    const png = { name: "image.png", type: "image/png", size: 12, lastModified: 1 };
    const files = imageFilesFromClipboard({
      items: [fileItem(png), textItem("hello")],
      files: [],
      getData: () => "",
    });
    assert.equal(files.length, 1);
    assert.equal(files[0], png);
  });

  it("ignores non-image files and empty clipboards", () => {
    const txt = { name: "note.txt", type: "text/plain", size: 4, lastModified: 1 };
    assert.deepEqual(imageFilesFromClipboard({ items: [fileItem(txt)], files: [txt], getData: () => "note" }), []);
    assert.deepEqual(imageFilesFromClipboard(null), []);
  });

  it("falls back to clipboard files when items are missing", () => {
    const jpg = { name: "shot.jpg", type: "image/jpeg", size: 20, lastModified: 2 };
    const files = imageFilesFromClipboard({ files: [jpg], getData: () => "" });
    assert.equal(files.length, 1);
    assert.equal(files[0], jpg);
  });

  it("keeps text paste in a field when the clipboard also has readable text", () => {
    const png = { name: "image.png", type: "image/png", size: 12, lastModified: 1 };
    const event = {
      target: { tagName: "TEXTAREA" },
      clipboardData: {
        items: [fileItem(png), textItem("这包薯片真的脆")],
        files: [png],
        getData: (type) => (type === "text/plain" ? "这包薯片真的脆" : ""),
      },
    };
    assert.equal(shouldTakePastedImages(event, [png]), false);
  });

  it("uploads a screenshot even when a text field is focused", () => {
    const png = { name: "image.png", type: "image/png", size: 12, lastModified: 1 };
    const event = {
      target: { tagName: "INPUT" },
      clipboardData: {
        items: [fileItem(png)],
        files: [png],
        getData: () => "",
      },
    };
    assert.equal(shouldTakePastedImages(event, [png]), true);
  });

  it("does not take paste when there is no image", () => {
    const event = {
      target: { tagName: "DIV" },
      clipboardData: { items: [textItem("手动加一个品")], files: [], getData: () => "手动加一个品" },
    };
    assert.equal(shouldTakePastedImages(event, []), false);
  });
});
