import { EditorList } from './source/editor-list';
import { Sheet } from './ui/sheet';

/** What a user sets for the devtools themselves. */
export function Options({ onClose }: { onClose: () => void }) {
  return (
    <Sheet onClose={onClose}>
      <EditorList />
    </Sheet>
  );
}
