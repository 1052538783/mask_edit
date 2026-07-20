import { isSsAdminAuthed } from '../../../server/auth/session';
import SSAdminLogin from '../SSAdminLogin';
import LogsViewer from './LogsViewer';

export const dynamic = 'force-dynamic';

export default async function LogsPage() {
  if (!(await isSsAdminAuthed())) return <SSAdminLogin />;
  return <LogsViewer />;
}
