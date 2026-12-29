import { snapshotPayload } from "../../shared/experience.js";

export async function persistSnapshotPatch({ client, session, snapshot, whenSnapshot, setSnapshot, patch }) {
  let current = snapshot || (await whenSnapshot?.());
  for (let attempt = 0; attempt < 2; attempt++) {
    const base = current?.payload && typeof current.payload === "object" ? current.payload : {};
    const nextPayload = snapshotPayload(base, patch);
    try {
      const saved = await client.request("/v1/snapshot", {
        method: "PUT",
        token: session.current.accessToken,
        body: { revision: current?.revision, payload: nextPayload },
      });
      const next = { revision: saved.revision, updatedAt: saved.updatedAt, payload: nextPayload };
      setSnapshot?.(next);
      return nextPayload;
    } catch (error) {
      if (attempt > 0 || error.status !== 409) throw error;
      const data = await client.request("/v1/snapshot", { token: session.current.accessToken });
      current = { revision: data.revision, updatedAt: data.updatedAt, payload: data.payload || {} };
    }
  }
  throw new Error("没保存上");
}
