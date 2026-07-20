import { isSsAdminAuthed } from '../../../../server/auth/session';
import SSAdminLogin from '../../SSAdminLogin';
import ChannelForm from './ChannelForm';

export const dynamic = 'force-dynamic';

export default async function ChannelEditPage() {
  if (!(await isSsAdminAuthed())) return <SSAdminLogin />;
  return <ChannelForm />;
}
