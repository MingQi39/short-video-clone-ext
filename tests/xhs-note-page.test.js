import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { extractXhsNoteInPage } from "../background/xhs-note-page.js";

const NOTE_ID = "6af9a41b000000001f0175bc";

function withPageGlobals(state, fn) {
  const prev = {
    state: globalThis.__INITIAL_STATE__,
    location: globalThis.location,
    document: globalThis.document,
  };
  globalThis.__INITIAL_STATE__ = state;
  globalThis.location = {
    pathname: `/explore/${NOTE_ID}`,
    href: `https://www.xiaohongshu.com/explore/${NOTE_ID}`,
  };
  globalThis.document = { querySelectorAll: () => [] };
  try {
    return fn();
  } finally {
    globalThis.__INITIAL_STATE__ = prev.state;
    globalThis.location = prev.location;
    globalThis.document = prev.document;
  }
}

function noteState(note) {
  return {
    note: {
      currentNoteId: NOTE_ID,
      noteDetailMap: { [NOTE_ID]: { note } },
    },
  };
}

describe("extractXhsNoteInPage", () => {
  it("reads current note subtitles and media from live state", () => {
    const mediaV2 = JSON.stringify({
      video: {
        subtitles: {
          "en-US": [{ url: "https://cdn.example/en.srt", language: "en-US" }],
          "zh-CN": [{ url: "https://cdn.example/zh.srt", language: "zh-CN" }],
        },
      },
      stream: { h264: [{ master_url: "http://cdn.example/video.mp4" }] },
    });
    const state = noteState({
      noteId: NOTE_ID,
      title: "测试标题",
      desc: "测试简介",
      user: { nickname: "测试作者" },
      video: { mediaV2 },
    });

    const out = withPageGlobals(state, () => extractXhsNoteInPage());

    assert.equal(out.noteId, NOTE_ID);
    assert.equal(out.title, "测试标题");
    assert.equal(out.description, "测试简介");
    assert.equal(out.author, "测试作者");
    assert.deepEqual(
      out.subtitleTracks.map((t) => t.lang),
      ["zh-CN", "en-US"]
    );
    assert.equal(out.mediaCandidates[0].url, "https://cdn.example/video.mp4");
  });

  it("does not fall back to another note when url has a note id", () => {
    const state = {
      note: {
        currentNoteId: "aaaaaaaaaaaaaaaaaaaaaaaa",
        noteDetailMap: {
          aaaaaaaaaaaaaaaaaaaaaaaa: {
            note: { noteId: "aaaaaaaaaaaaaaaaaaaaaaaa", title: "旧作品" },
          },
        },
      },
    };
    const out = withPageGlobals(state, () => extractXhsNoteInPage());
    assert.equal(out, null);
  });

  it("returns null for image notes without a video", () => {
    const state = noteState({ noteId: NOTE_ID, title: "图文", desc: "简介" });
    const out = withPageGlobals(state, () => extractXhsNoteInPage());
    assert.equal(out.title, "图文");
    assert.equal(out.subtitleTracks.length, 0);
    assert.equal(out.mediaCandidates.length, 0);
  });

  it("falls back to visible video and textTracks when state is missing", () => {
    const prev = {
      state: globalThis.__INITIAL_STATE__,
      location: globalThis.location,
      document: globalThis.document,
    };
    const video = {
      currentSrc: "https://cdn.example/visible.mp4",
      src: "",
      getAttribute: () => null,
      getBoundingClientRect: () => ({
        width: 200,
        height: 300,
        top: 0,
        bottom: 300,
      }),
      querySelectorAll: () => [],
      textTracks: [{ cues: [{ text: "第一句字幕" }, { text: "第二句字幕" }] }],
    };
    globalThis.__INITIAL_STATE__ = null;
    globalThis.location = {
      pathname: `/explore/${NOTE_ID}`,
      href: `https://www.xiaohongshu.com/explore/${NOTE_ID}`,
    };
    globalThis.document = {
      querySelectorAll(selector) {
        return selector === "video" ? [video] : [];
      },
    };
    try {
      const out = extractXhsNoteInPage();
      assert.equal(out.noteId, NOTE_ID);
      assert.equal(out.mediaCandidates[0].url, "https://cdn.example/visible.mp4");
      assert.equal(out.domSubtitleText, "第一句字幕\n第二句字幕");
    } finally {
      globalThis.__INITIAL_STATE__ = prev.state;
      globalThis.location = prev.location;
      globalThis.document = prev.document;
    }
  });
});
