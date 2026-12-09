import { Share2 } from 'lucide-react';
import type { RowAction } from '../../components/RowMenu';
import { useToast } from '../../components/ui';

/**
 * Share, beside a file's or a folder's ⋮ rather than inside it: the one thing
 * done to almost everything, one click away. `labelled` is the bigger button
 * at the top of a file's window or a folder's page.
 */
export function ShareButton({
  action, name, labelled = false,
}: { action: RowAction; name: string; labelled?: boolean }) {
  const toast = useToast();
  if (action.hidden) return null;
  const off = Boolean(action.disabled);
  const press = (e: React.MouseEvent) => {
    // The row under it opens the file or folder; this is not that.
    e.stopPropagation();
    if (off) {
      toast({ kind: 'warn', title: 'Nothing to share yet', body: action.disabledReason ?? 'This cannot be shared right now.' });
      return;
    }
    action.onSelect?.();
  };
  return labelled ? (
    <button
      type="button"
      className={`btn btn-secondary share-trigger ${off ? 'is-off' : ''}`}
      aria-disabled={off || undefined}
      title={off ? action.disabledReason : `Share ${name} outside GCloud`}
      onClick={press}
    >
      <Share2 size={15} /> <span className="share-trigger-label">Share</span>
    </button>
  ) : (
    <button
      type="button"
      className={`btn btn-ghost btn-icon row-share-trigger ${off ? 'is-off' : ''}`}
      aria-label={`Share ${name}`}
      aria-disabled={off || undefined}
      title={off ? action.disabledReason : `Share ${name}`}
      onClick={press}
      onKeyDown={(e) => e.stopPropagation()}
    >
      <Share2 size={16} />
    </button>
  );
}
