import { isSsAdminAuthed } from '../../../server/auth/session';
import { getPromptHistory, getPromptOptionEntries, getReferenceSlotEntries, maskEditPromptFilePath, maskEditPromptHistoryFilePath, readMaskEditPromptConfig } from '../../../server/promptCatalog';
import SSAdminLogin from '../SSAdminLogin';
import PromptEditor from './PromptEditor';

export const dynamic = 'force-dynamic';

export default async function PromptPage() {
  if (!(await isSsAdminAuthed())) return <SSAdminLogin />;
  const config = readMaskEditPromptConfig();
  return (
    <PromptEditor
      initialConfig={config}
      initialOptionGroups={getPromptOptionEntries(config)}
      initialReferenceSlots={getReferenceSlotEntries(config)}
      initialHistory={getPromptHistory()}
      filePath={maskEditPromptFilePath()}
      historyFilePath={maskEditPromptHistoryFilePath()}
    />
  );
}
