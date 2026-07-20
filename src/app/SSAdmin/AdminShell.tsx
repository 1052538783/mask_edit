'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { Icon } from './AdminUI';

const nav = [
  { href: '/SSAdmin', label: '概览', icon: 'home' as const },
  { href: '/SSAdmin/channels', label: '模型渠道配置', icon: 'cube' as const },
  { href: '/SSAdmin/models', label: '前端模型配置', icon: 'sliders' as const },
  { href: '/SSAdmin/prompt', label: 'Prompt配置', icon: 'prompt' as const },
  { href: '/SSAdmin/cost', label: '成本 / 积分配置', icon: 'coins' as const },
  { href: '/SSAdmin/tasks', label: '任务队列', icon: 'list' as const },
  { href: '/SSAdmin/logs', label: 'API日志', icon: 'file' as const },
  { href: '/SSAdmin/settings', label: '全局设置', icon: 'settings' as const },
  { href: '/SSAdmin/prompt-history', label: 'Prompt版本历史', icon: 'clock' as const },
];

const titles: Record<string, string> = {
  '/SSAdmin': '概览',
  '/SSAdmin/channels': '模型渠道配置',
  '/SSAdmin/channels/edit': '模型渠道配置 / 渠道新增 / 编辑',
  '/SSAdmin/models': '前端模型配置',
  '/SSAdmin/prompt': 'Prompt配置',
  '/SSAdmin/cost': '成本 / 积分配置',
  '/SSAdmin/tasks': '任务队列',
  '/SSAdmin/logs': 'API日志',
  '/SSAdmin/settings': '全局设置',
  '/SSAdmin/prompt-history': 'Prompt版本历史',
};

function isActive(pathname: string, href: string) {
  if (href === '/SSAdmin') return pathname === href;
  return pathname === href || pathname.startsWith(`${href}/`);
}

export default function AdminShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const title = titles[pathname] || titles[Object.keys(titles).find(path => pathname.startsWith(path)) || '/SSAdmin'];

  // 深色模式：与前端共用 <html>.dark + localStorage['ss-theme']（layout 内联脚本已防闪白）。
  const [theme, setTheme] = useState<'light' | 'dark'>('light');
  useEffect(() => {
    setTheme(document.documentElement.classList.contains('dark') ? 'dark' : 'light');
  }, []);
  const toggleTheme = useCallback(() => {
    setTheme(prev => {
      const next = prev === 'dark' ? 'light' : 'dark';
      document.documentElement.classList.toggle('dark', next === 'dark');
      try { localStorage.setItem('ss-theme', next); } catch { /* ignore */ }
      return next;
    });
  }, []);

  return (
    <div className="ss-admin">
      <aside className="ss-sidebar">
        <div className="ss-brand"><img src="/logo.png" alt="logo" /><span>SSAdmin</span></div>
        <nav className="ss-nav" aria-label="SSAdmin">
          {nav.map(item => (
            <Link key={item.href} className={`ss-nav-link ${isActive(pathname, item.href) ? 'active' : ''}`} href={item.href}>
              <Icon name={item.icon} size={22} />
              <span>{item.label}</span>
            </Link>
          ))}
        </nav>
      </aside>
      <main className="ss-main">
        <header className="ss-topbar">
          <div className="ss-breadcrumb">SSAdmin&nbsp;&nbsp;/&nbsp;&nbsp;{title}</div>
          <div className="ss-search">
            <Icon name="search" size={18} />
            <input placeholder="搜索模型、渠道、任务、日志等" aria-label="搜索模型、渠道、任务、日志等" />
          </div>
          <div className="ss-top-actions">
            <span className="ss-pill"><Icon name="shield" size={18} />内网环境</span>
            <span className="ss-pill success"><Icon name="check" size={18} />配置已生效</span>
            <button
              type="button"
              className="ss-theme-toggle"
              onClick={toggleTheme}
              title={theme === 'dark' ? '切换到浅色模式' : '切换到深色模式'}
              aria-label="切换深浅色模式"
            >
              {theme === 'dark' ? '☀️' : '🌙'}
            </button>
          </div>
        </header>
        <div className="ss-content">{children}</div>
      </main>
    </div>
  );
}
