import { useState } from "react";

const USER_KEY = "sv-web-username";

export function LoginPage({ client, onLoggedIn }) {
  const [username, setUsername] = useState(localStorage.getItem(USER_KEY) || "");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(event) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const data = await client.request("/v1/auth/login", {
        method: "POST",
        body: { username: username.trim(), password },
        retry: false,
      });
      const accessToken = String(data.access_token || "").trim();
      const refreshToken = String(data.refresh_token || "").trim();
      if (!accessToken || !refreshToken) throw new Error(data.error || "登录失败");
      localStorage.setItem(USER_KEY, username.trim());
      await onLoggedIn({
        accessToken,
        refreshToken,
        expiresAt: data.expires_at,
        userName: data.user_name || username.trim(),
      });
    } catch (err) {
      setError(err.message || "登录失败");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="login-screen">
      <form className="card login-card" onSubmit={submit}>
        <div className="mark" aria-hidden="true">桌</div>
        <h1>零食饮品桌拍</h1>
        <label className="field">
          用户名
          <input value={username} onChange={(event) => setUsername(event.target.value)} autoComplete="username" required />
        </label>
        <label className="field">
          密码
          <input type="password" value={password} onChange={(event) => setPassword(event.target.value)} autoComplete="current-password" required />
        </label>
        {error ? <p className="error">{error}</p> : null}
        <button className="primary" type="submit" disabled={busy}>{busy ? "正在登录…" : "登录"}</button>
      </form>
    </div>
  );
}
