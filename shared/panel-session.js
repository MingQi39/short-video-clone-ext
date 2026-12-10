const STORAGE_KEY = "panelWorkingSession";

function storageApi() {
  return globalThis.chrome?.storage?.session || globalThis.chrome?.storage?.local;
}

export async function loadPanelSession(storage = storageApi()) {
  if (!storage?.get) return null;
  const data = await storage.get(STORAGE_KEY);
  const session = data?.[STORAGE_KEY];
  return session && typeof session === "object" ? session : null;
}

export async function savePanelSession(session, storage = storageApi()) {
  if (!storage?.set || !session) return;
  await storage.set({
    [STORAGE_KEY]: {
      ...session,
      savedAt: Date.now(),
    },
  });
}
