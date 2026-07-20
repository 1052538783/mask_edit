'use client';

export default function SSAdminLogout() {
  async function logout() {
    await fetch('/api/ssadmin/logout', { method: 'POST' });
    window.location.reload();
  }
  return (
    <button onClick={logout} style={{ padding: '6px 12px', background: '#2a2f3a', color: '#e6e6e6', border: '1px solid #3a4150', borderRadius: 6, fontSize: 13, cursor: 'pointer' }}>
      退出登录
    </button>
  );
}
