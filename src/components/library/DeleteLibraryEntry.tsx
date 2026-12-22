import { useState } from 'react';
import * as Dialog from '@radix-ui/react-alert-dialog';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../../features/auth/AuthProvider';
import { useActiveView } from '../../features/auth/useActiveView';
import { cacheDeletedEntry } from '../../features/library/quoteCache';
import { deleteLibraryEntry } from '../../services/libraryService';
import { isCollection, entryTitle, type LibraryEntry } from '../../types';
import { message } from '../../lib/validation';
import { Spinner } from '../ui/LoadingIndicator';

export function DeleteLibraryEntry({ entry }: { entry: LibraryEntry }) {
  const [open, setOpen] = useState(false);
  const { session } = useAuth();
  const active = useActiveView();
  const client = useQueryClient(),
    navigate = useNavigate();
  const kind = isCollection(entry) ? 'collection' : 'book';
  const remove = useMutation({
    mutationFn: () => deleteLibraryEntry(kind, entry.id),
    onSuccess: async () => {
      if (!active.current) return;
      await cacheDeletedEntry(
        client,
        session!.user.id,
        kind,
        entry.id,
        () => active.current,
      );
      if (!active.current) return;
      navigate('/library', { replace: true });
    },
  });
  return (
    <Dialog.Root
      open={open}
      onOpenChange={(value) => {
        if (!remove.isPending) {
          setOpen(value);
          if (value) remove.reset();
        }
      }}
    >
      <Dialog.Trigger asChild>
        <button type="button" className="text-button entry-delete">
          Delete {kind}
        </button>
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className="dialog-overlay" />
        <Dialog.Content className="dialog managed-dialog">
          <Dialog.Title>Delete this {kind}?</Dialog.Title>
          <Dialog.Description>
            “{entryTitle(entry)}” and all its saved quotes and definitions will
            be permanently deleted from your library. This cannot be undone.
          </Dialog.Description>
          {remove.isError && (
            <p role="alert" className="field-error">
              {message(remove.error)}
            </p>
          )}
          <div className="actions dialog-footer">
            <Dialog.Cancel asChild>
              <button
                type="button"
                className="secondary"
                disabled={remove.isPending}
              >
                Cancel
              </button>
            </Dialog.Cancel>
            <button
              type="button"
              className="danger"
              disabled={remove.isPending}
              onClick={() => remove.mutate()}
            >
              {remove.isPending && <Spinner />}
              {remove.isPending ? 'Deleting…' : `Delete ${kind} and words`}
            </button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
