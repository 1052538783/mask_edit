import type { ReactNode } from 'react';
import AdminShell from './AdminShell';
import './admin.css';

export default function SSAdminLayout({ children }: { children: ReactNode }) {
  return <AdminShell>{children}</AdminShell>;
}
