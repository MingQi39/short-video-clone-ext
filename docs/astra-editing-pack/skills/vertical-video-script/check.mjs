#!/usr/bin/env node
// Checks the spoken script of a vertical short: no bracket left, a length that reads in the time aimed at, a first line that starts
// on the topic, one ask at most, short sentences said aloud, no web address or phone number read out, and claim words to back up.
// Node 18 or newer, no dependencies.
// Usage: node check.mjs [--seconds 30] [--json] script.txt   (or pipe the script in)
// Exit 0: no FAIL (WARN lines are advice). Exit 1: at least one FAIL. Exit 2: bad usage or no script.
import { readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";

/** Words a minute read aloud in English: slow, normal and fast. */
export const RATES = { slow: 150, normal: 183, fast: 196 };

/** This repository's own limits for a line said aloud: the first line, and any sentence. */
export const FIRST_LINE_MAX = 15;
export const SENTENCE_MAX = 25;

const WARM_UP = /^(?:hi|hey|hello|what'?s up|welcome\b|my name is|in this video|today (?:i|we)(?:'m| am|'re| are)? ?(?:going to|gonna)?|so,? today|before we (?:start|begin)|don'?t forget to)\b/i;
const ASKS = [
  [/\bfollow\b/i, "follow"],
  [/\bsubscribe\b/i, "subscribe"],
  [/\b(?:like|hit like|leave a like)\b(?= (?:this|the video|it\b))/i, "like"],
  [/\bcomment\b/i, "comment"],
  [/\bshare (?:this|it)\b/i, "share"],
  [/\blink in (?:the )?bio\b/i, "link in bio"],
  [/\b(?:book|call|order|visit|sign up|download|shop)\b/i, "a business ask"],
];
const PHONE = /\(?\b\d{3}\)?[\s.-]\d{3}[\s.-]\d{4}\b/;
const WEB = /\bwww\.|https?:\/\/|\b[\w-]+\.(?:com|net|org|co|io|app|biz|us|ca|co\.uk)\b/i;
const CLAIMS = [
  [/\bguarantee[ds]?\b|\bpromise[ds]?\b/i, "a guarantee or a promise"],
  [/\bbest\b|#1\b|\bnumber one\b|\bcheapest\b|\blowest prices?\b|\btop[- ]rated\b|\baward[- ]winning\b/i, "a best, a number one or a lowest price"],
  [/\b(?:studies|research|scientists|doctors|experts) (?:show|say|prove|found)\b|\bscientifically proven\b|\bclinically proven\b/i, "a claim about what studies or experts say: name the source or cut it"],
  [/\b\d+(?:\.\d+)?\s?(?:%|percent)\b/i, "a percentage: know where it comes from"],
];

export const wordCount = (text) => (text.match(/[\p{L}\p{N}][\p{L}\p{N}'’.:-]*/gu) ?? []).length;

/** The script's sentences, split after . ! or ? (headings, blank lines and stage notes in parentheses dropped). */
export function sentences(text) {
  return text
    .split(/\n+/)
    .map((line) => line.trim())
    .filter((line) => /\p{L}/u.test(line) && !line.startsWith("#") && !/^\(.*\)$/.test(line))
    .flatMap((line) => line.split(/(?<=[.!?]["”’]?)\s+(?=["“A-Z0-9[])/))
    .map((s) => s.trim())
    .filter((s) => /\p{L}/u.test(s));
}

/** Every check, in order: { level: "PASS" | "WARN" | "FAIL", check, detail }. */
export function checkScript(text, { seconds = 30 } = {}) {
  const list = sentences(text);
  const body = list.join(" ");
  const words = wordCount(body);
  const out = [];
  const add = (level, check, detail) => out.push({ level, check, detail });
  const quote = (s, n = 70) => `"${s.length > n ? `${s.slice(0, n)}...` : s}"`;

  const brackets = body.match(/\[[^\]]*\]/g) ?? [];
  add(brackets.length ? "FAIL" : "PASS", "filled in", brackets.length ? `${brackets.length} bracket${brackets.length === 1 ? "" : "s"} still to fill: ${[...new Set(brackets)].slice(0, 6).join(" ")}` : "no brackets left");

  const low = Math.floor((seconds * RATES.slow) / 60);
  const high = Math.floor((seconds * RATES.fast) / 60);
  const at = (wpm) => Math.round((words / wpm) * 60);
  add(words >= low && words <= high ? "PASS" : "WARN", "length", `${words} words: about ${at(RATES.normal)} seconds read aloud (${at(RATES.fast)} fast, ${at(RATES.slow)} slow); ${seconds} seconds holds about ${low} to ${high} words`);

  const first = list[0] ?? "";
  if (WARM_UP.test(first)) add("WARN", "first line", `opens on a greeting or a warm-up: start on the topic itself, ${quote(first)}`);
  else if (wordCount(first) > FIRST_LINE_MAX) add("WARN", "first line", `${wordCount(first)} words: keep the first line to ${FIRST_LINE_MAX} or fewer (this repository's own limit), ${quote(first)}`);
  else add("PASS", "first line", quote(first));

  const asks = ASKS.filter(([pattern]) => pattern.test(body)).map(([, name]) => name);
  add(asks.length > 1 ? "WARN" : "PASS", "one ask", asks.length > 1 ? `${asks.length} asks (${asks.join(", ")}): keep the one that matters most` : asks.length ? asks[0] : "no ask, which is fine for a story or an explainer");

  const long = list.filter((s) => wordCount(s) > SENTENCE_MAX);
  add(long.length ? "WARN" : "PASS", "sentence length", long.length ? `${long.length} sentence${long.length === 1 ? "" : "s"} over ${SENTENCE_MAX} words (this repository's own limit for a line said aloud): ${long.map((s) => quote(s, 50)).join(" ")}` : `every sentence ${SENTENCE_MAX} words or fewer`);

  const spoken = list.filter((s) => PHONE.test(s) || WEB.test(s));
  add(spoken.length ? "WARN" : "PASS", "read out", spoken.length ? `a phone number or web address is read out: put it on screen instead, ${quote(spoken[0])}` : "no phone number or web address read out");

  let flagged = 0;
  for (const [pattern, what] of CLAIMS) {
    const hit = list.find((s) => pattern.test(s));
    if (!hit) continue;
    flagged += 1;
    add("WARN", "claims", `${what}: ${quote(hit)} (word: "${hit.match(pattern)[0]}")`);
  }
  if (!flagged) add("PASS", "claims", "no guarantee, best, study or percentage words");

  return { words, seconds: at(RATES.normal), sentences: list.length, results: out };
}

function main(argv) {
  const args = argv.slice(2);
  const json = args.includes("--json");
  const i = args.indexOf("--seconds");
  const seconds = i >= 0 ? Number(args[i + 1]) : 30;
  if (!(seconds > 0)) {
    console.error("--seconds needs a number, such as 30");
    return 2;
  }
  const file = args.filter((a, n) => !a.startsWith("--") && n !== i + 1)[0];
  let text;
  try {
    text = readFileSync(file ?? 0, "utf8");
  } catch {
    console.error("usage: node check.mjs [--seconds 30] [--json] script.txt (or pipe the script in)");
    return 2;
  }
  if (!text.trim()) {
    console.error("no script given");
    return 2;
  }
  const report = checkScript(text, { seconds });
  if (json) console.log(JSON.stringify(report, null, 2));
  else {
    for (const r of report.results) console.log(`${r.level.padEnd(4)}  ${r.check}: ${r.detail}`);
    const fails = report.results.filter((r) => r.level === "FAIL").length;
    const warns = report.results.filter((r) => r.level === "WARN").length;
    console.log(`\n${fails} FAIL, ${warns} WARN`);
  }
  return report.results.some((r) => r.level === "FAIL") ? 1 : 0;
}

const isMain = (() => {
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
})();
if (isMain) process.exitCode = main(process.argv);
