import { isSsAdminAuthed } from '../../../server/auth/session';
import SSAdminLogin from '../SSAdminLogin';
import ModelsEditor from './ModelsEditor';

export const dynamic = 'force-dynamic';

export default async function ModelsPage() {
  if (!(await isSsAdminAuthed())) return <SSAdminLogin />;
  return <ModelsEditor />;
}
