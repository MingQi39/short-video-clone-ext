import { useEffect, useMemo, useState } from "react";
import { learnedKnowledgeFiles, snapshotPayload } from "../../../shared/experience.js";
import { knowledgeSection } from "../../../shared/knowledge.js";
import { knowledgeFiles as bundledFiles } from "virtual:knowledge-files";

const bundled = (Array.isArray(bundledFiles) ? bundledFiles : []).filter(visibleFile);
const GROUPS = [
  ["principles", "原则"],
  ["structures", "结构"],
  ["notes", "自己积累"],
  ["learned", "视频积累"],
];

export function KnowledgePage({ client, session, snapshot, setSnapshot, whenSnapshot, notify }) {
  const [files, setFiles] = useState([]);
  const [open, setOpen] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let stop = false;
    client
      .request("/v1/knowledge", { token: session.current.accessToken })
      .then((data) => {
        if (stop || !Array.isArray(data.files)) return;
        // 服务端返回的是这个账号自己的知识库；空的也照样用，不退回打包进来的共用知识库。
        const list = data.files.filter(visibleFile);
        setFiles(list);
        setOpen((current) => (current && list.some((item) => item.file === current) ? current : (desktop() ? firstDoc(list) : "")));
        return;
      })
      .catch((error) => {
        if (stop) return;
        // 只有连不上服务端时才用打包进来的共用知识库。
        setFiles(bundled);
        setOpen((current) => current || (desktop() ? firstDoc(bundled) : ""));
        if (!bundled.length) setNote(error.message || "知识库没有打开");
      });
    return () => {
      stop = true;
    };
  }, [client, session, snapshot?.revision]);

  const docs = useMemo(() => visibleNotes(files, snapshot?.payload).map(toDoc), [files, snapshot]);
  const current = docs.find((item) => item.file === open) || null;
  const groups = useMemo(() => groupDocs(docs), [docs]);

  async function removeFile(file) {
    if (!file || busy) return;
    if (!window.confirm("确定删除这条知识？删除后不能恢复。")) return;
    setBusy(true);
    setNote("");
    try {
      const currentSnap = snapshot || (await whenSnapshot?.());
      const base = currentSnap?.payload && typeof currentSnap.payload === "object" ? currentSnap.payload : {};
      const hidden = new Set(Array.isArray(base.hiddenKnowledge) ? base.hiddenKnowledge : []);
      hidden.add(file);
      const removed = new Set(Array.isArray(base.removedExperienceIds) ? base.removedExperienceIds : []);
      let experiences = Array.isArray(base.experiences) ? base.experiences : [];
      const learned = String(file).match(/^notes\/learned-(.+)\.md$/);
      if (learned) {
        removed.add(learned[1]);
        experiences = experiences.filter((item) => String(item?.id) !== learned[1]);
      }
      const nextPayload = snapshotPayload(base, {
        experiences,
        hiddenKnowledge: [...hidden],
        removedExperienceIds: [...removed],
      });
      const saved = await client.request("/v1/snapshot", {
        method: "PUT",
        token: session.current.accessToken,
        body: { revision: currentSnap?.revision, payload: nextPayload },
      });
      setSnapshot?.({ revision: saved.revision, updatedAt: saved.updatedAt, payload: nextPayload });
      setFiles((list) => list.filter((item) => item.file !== file));
      setOpen("");
      notify?.("已删除");
    } catch (error) {
      setNote(error.message || "没删掉");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={`file-browser${current ? " reading" : ""}`}>
      <aside className="file-tree">
        {note ? <p className="status">{note}</p> : null}
        {groups.map((group) => (
          <section key={group.id}>
            <p className="file-dir">{group.label}</p>
            {group.docs.length ? group.docs.map((item) => (
              <button
                key={item.file}
                type="button"
                className="file-row"
                aria-current={item.file === open ? "true" : undefined}
                onClick={() => setOpen(item.file)}
              >
                {item.title}
              </button>
            )) : <p className="file-empty">还没有</p>}
          </section>
        ))}
      </aside>
      <Preview
        doc={current}
        busy={busy}
        onBack={() => setOpen("")}
        onDelete={current ? () => removeFile(current.file) : undefined}
        onPrev={current && docs.indexOf(current) > 0 ? () => setOpen(docs[docs.indexOf(current) - 1].file) : undefined}
        onNext={current && docs.indexOf(current) >= 0 && docs.indexOf(current) < docs.length - 1 ? () => setOpen(docs[docs.indexOf(current) + 1].file) : undefined}
      />
    </div>
  );
}

function Preview({ doc, busy, onBack, onDelete, onPrev, onNext }) {
  if (!doc) return <div className="file-view" />;
  return (
    <section className="file-view">
      <header className="file-bar">
        <button type="button" className="text-btn file-back" onClick={onBack}>返回</button>
        <b className="file-name">{doc.title}</b>
        <span className="file-nav">
          <button type="button" className="text-btn" disabled={!onPrev} onClick={onPrev}>上一条</button>
          <button type="button" className="text-btn" disabled={!onNext} onClick={onNext}>下一条</button>
        </span>
        {onDelete ? <button type="button" className="text-btn file-copy" disabled={busy} onClick={onDelete}>删除</button> : null}
      </header>
      <article className="md-doc">
        {doc.blocks.map((block, index) => <Block key={index} block={block} />)}
      </article>
    </section>
  );
}

function Block({ block }) {
  if (block.type === "h") {
    const Tag = block.level === 1 ? "h1" : block.level === 2 ? "h2" : "h3";
    return <Tag>{inline(block.text)}</Tag>;
  }
  if (block.type === "ul" || block.type === "ol") {
    const Tag = block.type === "ul" ? "ul" : "ol";
    return <Tag>{block.items.map((item, index) => <li key={index}>{inline(item)}</li>)}</Tag>;
  }
  if (block.type === "table") {
    const [head, ...body] = block.rows;
    return (
      <table>
        {head ? <thead><tr>{head.map((cell, index) => <th key={index}>{inline(cell)}</th>)}</tr></thead> : null}
        <tbody>
          {body.map((row, index) => (
            <tr key={index}>{row.map((cell, cellIndex) => <td key={cellIndex}>{inline(cell)}</td>)}</tr>
          ))}
        </tbody>
      </table>
    );
  }
  return <p>{inline(block.text)}</p>;
}

function inline(text) {
  const parts = [];
  const re = /(\*\*[^*]+\*\*|`[^`]+`)/g;
  let last = 0;
  let mark;
  let key = 0;
  const source = String(text || "");
  while ((mark = re.exec(source))) {
    if (mark.index > last) parts.push(source.slice(last, mark.index));
    const token = mark[0];
    parts.push(token.startsWith("**")
      ? <strong key={key++}>{token.slice(2, -2)}</strong>
      : <code key={key++}>{token.slice(1, -1)}</code>);
    last = mark.index + token.length;
  }
  if (last < source.length) parts.push(source.slice(last));
  return parts;
}

function toDoc(file) {
  const text = stripFrontmatter(file.raw);
  const title = text.match(/^#\s+(.+)$/m)?.[1]?.trim() || file.file;
  return { file: file.file, title, blocks: parseBlocks(text) };
}

function stripFrontmatter(raw) {
  return String(raw || "").replace(/^\uFEFF/, "").replace(/\r\n/g, "\n").replace(/^---\n[\s\S]*?\n---\n*/, "").trim();
}

function parseBlocks(text) {
  const lines = text.split("\n");
  const blocks = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) {
      i += 1;
      continue;
    }
    const heading = line.match(/^(#{1,3})\s+(.+)$/);
    if (heading) {
      blocks.push({ type: "h", level: heading[1].length, text: heading[2].trim() });
      i += 1;
      continue;
    }
    if (line.trim().startsWith("|")) {
      const rows = [];
      while (i < lines.length && lines[i].trim().startsWith("|")) {
        const row = lines[i].trim();
        if (!/^\|[\s|:-]+\|$/.test(row)) rows.push(row.split("|").slice(1, -1).map((cell) => cell.trim()));
        i += 1;
      }
      if (rows.length) blocks.push({ type: "table", rows });
      continue;
    }
    if (/^[-*]\s+/.test(line)) {
      const items = [];
      while (i < lines.length && /^[-*]\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^[-*]\s+/, "").trim());
        i += 1;
      }
      blocks.push({ type: "ul", items });
      continue;
    }
    if (/^\d+[.)]\s+/.test(line)) {
      const items = [];
      while (i < lines.length && /^\d+[.)]\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\d+[.)]\s+/, "").trim());
        i += 1;
      }
      blocks.push({ type: "ol", items });
      continue;
    }
    const para = [];
    while (
      i < lines.length
      && lines[i].trim()
      && !/^#{1,3}\s+/.test(lines[i])
      && !lines[i].trim().startsWith("|")
      && !/^[-*]\s+/.test(lines[i])
      && !/^\d+[.)]\s+/.test(lines[i])
    ) {
      para.push(lines[i].trim());
      i += 1;
    }
    blocks.push({ type: "p", text: para.join("") });
  }
  return blocks;
}

function visibleFile(file) {
  const name = String(file?.file || "");
  if (!name.endsWith(".md")) return false;
  if (/(^|\/)(INDEX|README)\.md$/.test(name)) return false;
  if (name.startsWith("inbox/")) return false;
  return true;
}

function visibleNotes(files, payload) {
  const hidden = new Set(Array.isArray(payload?.hiddenKnowledge) ? payload.hiddenKnowledge : []);
  const removed = new Set((Array.isArray(payload?.removedExperienceIds) ? payload.removedExperienceIds : []).map((item) => String(item)));
  const extras = learnedKnowledgeFiles(payload?.experiences, {
    removedIds: payload?.removedExperienceIds,
    hidden: payload?.hiddenKnowledge,
  });
  const seen = new Set();
  const merged = [];
  for (const item of [...(Array.isArray(files) ? files : []), ...extras]) {
    const name = String(item?.file || "");
    if (!name || seen.has(name) || hidden.has(name)) continue;
    const learned = name.match(/^notes\/learned-(.+)\.md$/);
    if (learned && removed.has(learned[1])) continue;
    seen.add(name);
    merged.push(item);
  }
  return merged.filter(visibleFile);
}

function groupDocs(docs) {
  return GROUPS
    .map(([id, label]) => ({
      id,
      label,
      docs: docs.filter((item) => knowledgeSection(item.file) === id),
    }))
    .filter((group) => group.id === "learned" || group.docs.length);
}

function firstDoc(files) {
  const docs = files.map((file) => file.file || file);
  return docs.find((file) => String(file).startsWith("principles/"))
    || docs.find((file) => String(file).startsWith("structures/"))
    || docs[0]
    || "";
}

function desktop() {
  return window.matchMedia("(min-width: 900px)").matches;
}
