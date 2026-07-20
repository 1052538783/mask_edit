import { isSsAdminAuthed } from '../../../server/auth/session';
import SSAdminLogin from '../SSAdminLogin';
import ChannelsEditor from './ChannelsEditor';

export const dynamic = 'force-dynamic';

export default async function ChannelsPage() {
  if (!(await isSsAdminAuthed())) return <SSAdminLogin />;
  return <ChannelsEditor />;
}
