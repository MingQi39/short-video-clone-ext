import { useEffect, useMemo, useRef, useState } from "react";
import { clearCachedSnapshot, createClient, loadCachedSnapshot, loadSession, saveCachedSnapshot, saveSession } from "./api.js";
import { DeskPage, PlanPage } from "./pages/desk.jsx";
import { KnowledgePage } from "./pages/knowledge.jsx";
import { ScriptLibraryPage } from "./pages/library.jsx";
import { LoginPage } from "./pages/login.jsx";
import { PickPage } from "./pages/pick.jsx";
import { SettingsPage } from "./pages/settings.jsx";
import { ReviewPage } from "./pages/review.jsx";
import { TodayPage } from "./pages/today.jsx";
import { findDeskPlan } from "../../shared/desk-plan.js";

const TABS = [
  { id: "today", label: "今日" },
  { id: "desk", label: "脚本" },
  { id: "knowledge", label: "知识" },
  { id: "pick", label: "选品" },
  { id: "settings", label: "设置" },
];

function readRoute() {
  const hash = decodeURIComponent(location.hash.replace(/^#/, ""));
  if (hash.startsWith("plan/")) return { tab: "desk", planId: hash.slice(5), view: "" };
  if (hash.startsWith("review/")) return { tab: "desk", planId: "", view: "review", reviewId: hash.slice(7) };
  if (hash === "reviews") return { tab: "desk", planId: "", view: "reviews" };
  if (hash.startsWith("analyze-plan/")) return { tab: "desk", planId: "", view: "review-new", reviewPlanId: hash.slice(13) };
  if (hash === "knowledge/scripts") return { tab: "knowledge", planId: "", view: "scripts" };
  if (hash.startsWith("pick/item/")) return { tab: "pick", planId: "", view: "", pickItemId: hash.slice(10) };
  if (hash.startsWith("desk/item/")) return { tab: "desk", planId: "", view: "", loopItemId: hash.slice(10) };
  const tab = TABS.some((item) => item.id === hash) ? hash : "today";
  return { tab, planId: "", view: "" };
}

export function App() {
  const sessionRef = useRef(loadSession());
  const [session, setSession] = useState(sessionRef.current);
  const cached = loadCachedSnapshot(sessionRef.current?.userName || "");
  const snapshotRef = useRef(cached);
  const flight = useRef(null);
  const [snapshot, setSnapshot] = useState(cached);
  const [route, setRoute] = useState(readRoute);
  const deskDraftRef = useRef(null);
  const tab = route.tab;
  const planId = route.planId;
  const scripts = route.view === "scripts";
  const reviewsView = route.view === "reviews" || route.view === "review" || route.view === "review-new";
  const reviewId = route.reviewId || "";
  const reviewPlanId = route.reviewPlanId || "";
  const pickItemId = route.pickItemId || "";
  const loopItemId = route.loopItemId || "";
  const [toast, setToast] = useState("");

  const client = useMemo(
    () =>
      createClient(sessionRef, () => {
        sessionRef.current = null;
        setSession(null);
        setSnapshot(null);
      }),
    []
  );

  function remember(next) {
    sessionRef.current = next;
    saveSession(next);
    setSession(next);
  }

  function rememberSnapshot(next) {
    snapshotRef.current = next;
    setSnapshot(next);
    saveCachedSnapshot(sessionRef.current?.userName || "", next);
  }

  function loadSnapshot(token = sessionRef.current?.accessToken) {
    if (flight.current) return flight.current;
    flight.current = client
      .request("/v1/snapshot", { token })
      .then((data) => {
        const next = { revision: data.revision, updatedAt: data.updatedAt, payload: data.payload || {} };
        rememberSnapshot(next);
        return next;
      })
      .finally(() => {
        flight.current = null;
      });
    return flight.current;
  }

  useEffect(() => {
    let alive = true;
    if (!sessionRef.current) return undefined;
    (async () => {
      const exp = Number(sessionRef.current.expiresAt) || 0;
      if (exp && Date.now() > exp - 60_000) {
        const ok = await client.refresh();
        if (!ok || !alive) return;
        setSession({ ...sessionRef.current });
      }
      try {
        await loadSnapshot();
      } catch (error) {
        if (alive && !snapshotRef.current) setToast(error.message || "同步失败");
      }
    })();
    return () => {
      alive = false;
    };
  }, [client]);

  useEffect(() => {
    if (!toast) return undefined;
    const timer = setTimeout(() => setToast(""), 1800);
    return () => clearTimeout(timer);
  }, [toast]);

  useEffect(() => {
    const onHash = () => setRoute(readRoute());
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  function openTab(id) {
    location.hash = id;
  }

  function openPlan(id) {
    location.hash = `plan/${encodeURIComponent(id)}`;
  }

  async function logout() {
    const refresh = sessionRef.current?.refreshToken;
    remember(null);
    deskDraftRef.current = null;
    snapshotRef.current = null;
    setSnapshot(null);
    clearCachedSnapshot();
    if (refresh) {
      client.request("/v1/auth/logout", { method: "POST", body: { refresh_token: refresh }, retry: false }).catch(() => {});
    }
  }

  if (!session) {
    return (
      <LoginPage
        client={client}
        onLoggedIn={(next) => {
          remember(next);
          const stored = loadCachedSnapshot(next.userName);
          snapshotRef.current = stored;
          setSnapshot(stored);
          loadSnapshot(next.accessToken).catch((error) => {
            if (!snapshotRef.current) setToast(error.message || "同步失败");
          });
        }}
      />
    );
  }

  const payload = snapshot?.payload && typeof snapshot.payload === "object" ? snapshot.payload : {};
  const plans = Array.isArray(payload.deskPlans) ? payload.deskPlans : [];
  const openPlanItem = planId ? findDeskPlan(plans, planId) : null;
  const detail = Boolean(planId);
  const current = TABS.find((item) => item.id === tab) || TABS[0];
  const title = planId ? (openPlanItem?.name || "方案") : scripts ? "字幕脚本" : reviewsView ? "发布后分析" : current.label;

  return (
    <div className="shell">
      <aside className="sidebar">
        <div className="brand">
          <span className="mark" aria-hidden="true">桌</span>
          <strong>零食饮品桌拍</strong>
        </div>
        <nav aria-label="页面">
          {TABS.map((item) => (
            <button key={item.id} type="button" aria-current={tab === item.id ? "page" : undefined} onClick={() => openTab(item.id)}>
              {item.label}
            </button>
          ))}
        </nav>
        <div className="sidebar-account">
          <p className="sidebar-user">{session.userName || "已登录"}</p>
          <button type="button" className="text-btn" onClick={logout}>退出登录</button>
        </div>
      </aside>
      <div className="stage">
        <header className="page-head">
          {planId ? (
            <button type="button" className="text-btn" onClick={() => openTab("desk")}>返回</button>
          ) : null}
          {scripts ? (
            <button type="button" className="text-btn" onClick={() => openTab("knowledge")}>返回</button>
          ) : null}
          {reviewsView ? (
            <button type="button" className="text-btn" onClick={() => openTab("desk")}>返回</button>
          ) : null}
          <h1>{title}</h1>
          <div className="head-actions">
            {!detail && !scripts && tab === "knowledge" ? (
              <button type="button" className="entry-btn" onClick={() => { location.hash = "knowledge/scripts"; }}>
                <CaptionIcon />
                字幕脚本
              </button>
            ) : null}
            {detail ? null : (
              <button
                type="button"
                className="text-btn"
                onClick={() => loadSnapshot().then(() => setToast("已刷新")).catch((error) => setToast(error.message))}
              >
                刷新
              </button>
            )}
            <button type="button" className="text-btn head-logout" onClick={logout}>退出</button>
          </div>
        </header>
        <main className="page">
          {planId ? (
            <PlanPage
              plan={openPlanItem}
              client={client}
              session={sessionRef}
              payload={payload}
              snapshot={snapshot}
              setSnapshot={rememberSnapshot}
              whenSnapshot={loadSnapshot}
              notify={setToast}
            />
          ) : null}
          {!detail && !reviewsView && tab === "today" ? (
            <TodayPage client={client} session={sessionRef} payload={payload} snapshot={snapshot} setSnapshot={rememberSnapshot} whenSnapshot={loadSnapshot} notify={setToast} />
          ) : null}
          {!detail && !reviewsView && tab === "desk" ? (
            <DeskPage client={client} session={sessionRef} payload={payload} snapshot={snapshot} setSnapshot={rememberSnapshot} notify={setToast} whenSnapshot={loadSnapshot} onOpen={openPlan} draftRef={deskDraftRef} loopItemId={loopItemId} />
          ) : null}
          {!detail && reviewsView ? (
            <ReviewPage
              client={client}
              session={sessionRef}
              snapshot={snapshot}
              setSnapshot={rememberSnapshot}
              whenSnapshot={loadSnapshot}
              notify={setToast}
              planId={reviewPlanId}
              reviewId={reviewId}
              onOpen={(id) => { location.hash = id ? ("review/" + id) : "reviews"; }}
            />
          ) : null}
          {!detail && !scripts && tab === "knowledge" ? (
            <KnowledgePage client={client} session={sessionRef} snapshot={snapshot} setSnapshot={rememberSnapshot} whenSnapshot={loadSnapshot} notify={setToast} />
          ) : null}
          {!detail && scripts ? (
            <ScriptLibraryPage client={client} session={sessionRef} snapshot={snapshot} setSnapshot={rememberSnapshot} whenSnapshot={loadSnapshot} notify={setToast} />
          ) : null}
          {!detail && tab === "pick" ? <PickPage client={client} session={sessionRef} payload={payload} snapshot={snapshot} setSnapshot={rememberSnapshot} whenSnapshot={loadSnapshot} notify={setToast} itemId={pickItemId} /> : null}
          {!detail && tab === "settings" ? (
            <SettingsPage
              client={client}
              session={session}
              payload={payload}
              snapshot={snapshot}
              setSnapshot={rememberSnapshot}
              whenSnapshot={loadSnapshot}
              onLogout={logout}
              notify={setToast}
            />
          ) : null}
        </main>
      </div>
      <nav className="tabbar" aria-label="页面">
        {TABS.map((item) => (
          <button key={item.id} type="button" data-tab={item.id} aria-current={tab === item.id ? "page" : undefined} onClick={() => openTab(item.id)}>
            {item.label}
          </button>
        ))}
      </nav>
      {toast ? <p className="toast">{toast}</p> : null}
    </div>
  );
}

function CaptionIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <rect x="3" y="5" width="18" height="14" rx="2" />
      <path d="M7 11h10M7 15h6" />
    </svg>
  );
}
