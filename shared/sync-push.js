import { getSettings } from "./settings.js";
import { pushToCloud, isSyncActive } from "./sync.js";
import { ensureAuthSession } from "./auth.js";

/** 已登录云同步时后台推送；失败静默（避免打断主流程） */
export async function maybePushCloudSync() {
  try {
    let settings = await getSettings();
    if (!isSyncActive(settings)) return { ok: true, skipped: true };
    const session = await ensureAuthSession(settings);
    if (!session.ok) return { ok: false, error: session.error };
    settings = session.settings || (await getSettings());
    return await pushToCloud(settings);
  } catch (e) {
    return { ok: false, error: String(e?.message || e) };
  }
}
