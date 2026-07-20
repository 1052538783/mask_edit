'use client';

import { useState } from 'react';

export default function SSAdminLogin() {
  const [user, setUser] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError('');
    try {
      const res = await fetch('/api/ssadmin/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ user, password }),
      });
      if (res.ok) {
        window.location.reload();
      } else {
        setError('账号或密码错误');
      }
    } catch {
      setError('网络错误，请重试');
    } finally {
      setLoading(false);
    }
  }
  return (
    <form onSubmit={submit} className="ss-card ss-login-card" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
        <img src="/logo.png" alt="logo" style={{ width: 40, height: 40, objectFit: 'contain' }} />
        <h2 style={{ margin: 0, fontSize: 24 }}>登录 SSAdmin</h2>
      </div>
      <p className="ss-muted ss-small">用于管理模型渠道、Prompt、日志与运行配置。</p>
      <label className="ss-label">账号
        <input className="ss-input" style={{ marginTop: 8 }} value={user} onChange={e => setUser(e.target.value)} autoComplete="username" />
      </label>
      <label className="ss-label">密码
        <input className="ss-input" style={{ marginTop: 8 }} type="password" value={password} onChange={e => setPassword(e.target.value)} autoComplete="current-password" />
      </label>
      {error && <div style={{ color: '#ef4444', fontSize: 13 }}>{error}</div>}
      <button className="ss-btn primary" type="submit" disabled={loading}>
        {loading ? '登录中…' : '登录'}
      </button>
    </form>
  );
}
