import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { buildAsrProgress, formatByteSize, formatElapsed } from "../shared/asr-progress.js";

describe("formatByteSize", () => {
  it("picks a readable unit", () => {
    assert.equal(formatByteSize(0), "0 B");
    assert.equal(formatByteSize(512 * 1024), "512 KB");
    assert.equal(formatByteSize(5 * 1024 * 1024), "5 MB");
    assert.equal(formatByteSize(12.4 * 1024 * 1024), "12.4 MB");
  });
});

describe("formatElapsed", () => {
  it("formats seconds and minutes", () => {
    assert.equal(formatElapsed(12000), "12 秒");
    assert.equal(formatElapsed(60000), "1 分");
    assert.equal(formatElapsed(65000), "1 分 5 秒");
  });
});

describe("buildAsrProgress", () => {
  it("turns a known download size into a partial bar", () => {
    const start = buildAsrProgress({ phase: "download", loaded: 0, total: 10 * 1024 * 1024 });
    const mid = buildAsrProgress({
      phase: "download",
      loaded: 5 * 1024 * 1024,
      total: 10 * 1024 * 1024,
    });
    const end = buildAsrProgress({
      phase: "download",
      loaded: 10 * 1024 * 1024,
      total: 10 * 1024 * 1024,
    });
    assert.equal(start.indeterminate, false);
    assert.equal(mid.detail, "5 MB / 10 MB");
    assert.ok(start.percent < mid.percent);
    assert.ok(mid.percent < end.percent);
    assert.ok(end.percent < 50);
  });

  it("keeps an unknown download size indeterminate", () => {
    const view = buildAsrProgress({ phase: "download", loaded: 0, total: 0, via: "page" });
    assert.equal(view.indeterminate, true);
    assert.equal(view.label, "正在从作品页下载");
    assert.equal(view.detail, "");
  });

  it("shows bytes already received when the total is unknown", () => {
    const view = buildAsrProgress({ phase: "download", loaded: 2 * 1024 * 1024, total: 0 });
    assert.equal(view.indeterminate, true);
    assert.equal(view.detail, "已下载 2 MB");
  });

  it("lets a retry note replace the stage label", () => {
    const view = buildAsrProgress({
      phase: "download",
      loaded: 0,
      total: 0,
      note: "这条没识别出来，正在换一条音轨",
    });
    assert.equal(view.label, "这条没识别出来，正在换一条音轨");
  });

  it("advances recognition with elapsed time and stops short of 100", () => {
    const at = (elapsedMs) => buildAsrProgress({ phase: "recognize", elapsedMs }).percent;
    assert.ok(at(0) < at(3000));
    assert.ok(at(3000) < at(15000));
    assert.ok(at(15000) < at(60000));
    assert.ok(at(10 * 60 * 1000) < 97);
    assert.equal(buildAsrProgress({ phase: "recognize", elapsedMs: 0 }).detail, "已提交，等待识别结果");
    assert.equal(buildAsrProgress({ phase: "recognize", elapsedMs: 12000 }).detail, "已等待 12 秒");
  });

  it("marks fixed stages and ignores unknown ones", () => {
    assert.equal(buildAsrProgress({ phase: "prepare" }).label, "正在读取作品");
    assert.equal(buildAsrProgress({ phase: "done" }).percent, 100);
    assert.equal(buildAsrProgress({ phase: "nope" }), null);
    assert.equal(buildAsrProgress({}), null);
  });
});
