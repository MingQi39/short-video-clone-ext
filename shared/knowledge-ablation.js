/**
 * 检索模块消融：固定卡片和用例，只改检索开关，不改生产默认配置。
 */

const GROUPS = {
  A: { notes: false, manualTopics: false, bm25: false, ngram: false, concepts: false, autoTopics: false, structureBudget: false },
  B: { notes: true, manualTopics: true, bm25: false, ngram: false, concepts: false, autoTopics: false, structureBudget: false },
  C: { notes: true, manualTopics: true, bm25: true, ngram: false, concepts: false, autoTopics: false, structureBudget: false },
  D: { notes: true, manualTopics: true, bm25: true, ngram: true, concepts: false, autoTopics: false, structureBudget: false },
  E: { notes: true, manualTopics: true, bm25: true, ngram: true, concepts: true, autoTopics: false, structureBudget: false },
  F: { notes: true, manualTopics: true, bm25: true, ngram: true, concepts: true, autoTopics: true, structureBudget: false },
  G: { notes: true, manualTopics: true, bm25: true, ngram: true, concepts: true, autoTopics: true, structureBudget: true },
};

function idsOf(result) {
  return (result.injected || []).map((card) => card.id);
}

function metrics(cases, retrieve) {
  let hit = 0;
  let predicted = 0;
  let relevant = 0;
  let emptyOk = 0;
  let emptyCases = 0;
  let notesInjected = 0;
  let returnedHits = 0;
  let returnedPred = 0;
  for (const item of cases) {
    const result = retrieve(item);
    const injected = idsOf(result);
    const notes = (result.injected || []).filter((card) => card.layer === "note").map((card) => card.id);
    notesInjected += notes.length;
    const want = new Set(item.relevant || []);
    const got = notes.filter((id) => want.has(id));
    hit += got.length;
    predicted += Math.min(4, notes.length);
    returnedHits += got.length;
    returnedPred += notes.length;
    relevant += want.size;
    if (!(item.relevant || []).length) {
      emptyCases += 1;
      const leaked = (item.forbidden || []).some((id) => injected.includes(id)) || notes.length > 0;
      if (!leaked) emptyOk += 1;
    }
  }
  return {
    recallAt4: relevant ? hit / relevant : 1,
    precisionAt4: predicted ? hit / predicted : 1,
    returnedPrecision: returnedPred ? returnedHits / returnedPred : 1,
    averageNotes: cases.length ? notesInjected / cases.length : 0,
    emptyCorrect: emptyCases ? emptyOk / emptyCases : 1,
    notesInjected,
  };
}

export function runRetrievalAblation({ cards = [], cases = [], retrieveKnowledge } = {}) {
  if (typeof retrieveKnowledge !== "function") {
    throw new Error("retrieveKnowledge required");
  }
  const groups = {};
  const channel = {};
  for (const [name, ablation] of Object.entries(GROUPS)) {
    const row = metrics(cases, (item) => retrieveKnowledge(cards, {
      category: item.category || item.input?.category,
      query: item.query,
      input: item.input,
      task: item.task,
      ablation: { ...ablation, mode: "channel" },
    }));
    groups[name] = row;
    channel[name] = row;
  }
  const source = {};
  for (const key of ["manualTopics", "concepts", "autoTopics", "bm25", "ngram", "notes"]) {
    source[key] = metrics(cases, (item) => retrieveKnowledge(cards, {
      category: item.category || item.input?.category,
      query: item.query,
      input: item.input,
      task: item.task,
      ablation: { notes: true, manualTopics: true, bm25: true, ngram: true, concepts: true, autoTopics: true, structureBudget: true, [key]: false, mode: "source" },
    }));
  }
  return {
    groups,
    channel,
    source,
    productionUnchanged: true,
    delayed: ["H"],
  };
}
