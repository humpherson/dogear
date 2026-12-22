import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate } from 'react-router-dom';
import { QuoteForm } from '../components/quotes/QuoteForm';
import { useAuth } from '../features/auth/AuthProvider';
import { useActiveView } from '../features/auth/useActiveView';
import { cacheSavedQuote } from '../features/library/quoteCache';
import { saveQuickItem } from '../services/quotesService';
import { message, type EditorFields } from '../lib/validation';
import { entryPath } from '../types';

export function QuickAddPage() {
  const { session } = useAuth();
  const active = useActiveView();
  const client = useQueryClient(),
    navigate = useNavigate();
  const [itemType, setItemType] = useState<'quote' | 'definition'>('quote');
  const [drafts, setDrafts] = useState<
    Record<'quote' | 'definition', EditorFields>
  >({
    quote: { text: '', note: '', page_number: '' },
    definition: {
      item_type: 'definition',
      term: '',
      text: '',
      note: '',
      page_number: '',
      lookup_attribution: null,
    },
  });
  const save = useMutation({
    mutationFn: saveQuickItem,
    onSuccess: async (result) => {
      if (!active.current) return;
      await cacheSavedQuote(
        client,
        session!.user.id,
        result,
        () => active.current,
      );
      if (!active.current) return;
      navigate(entryPath(result.library_entry));
    },
  });
  return (
    <>
      <Link className="back-link" to="/library">
        ← Your library
      </Link>
      <div className="page-heading">
        <div>
          <p className="eyebrow">Save now, organise later</p>
          <h1>
            Quick add<span className="gold">.</span>
          </h1>
          <p className="muted">
            Keep the words while they’re with you. Your Quick add collection
            gives them a home.
          </p>
        </div>
      </div>
      <section className="paper-panel quick-add-editor">
        <div
          className="item-type-switch"
          role="group"
          aria-label="What would you like to keep?"
        >
          {(['quote', 'definition'] as const).map((kind) => (
            <button
              key={kind}
              type="button"
              aria-pressed={itemType === kind}
              disabled={save.isPending}
              onClick={() => {
                setItemType(kind);
                save.reset();
              }}
            >
              {kind === 'quote' ? 'Quote' : 'Definition'}
            </button>
          ))}
        </div>
        <QuoteForm
          key={itemType}
          creating
          collection
          focusOnMount
          scrollOnMount={false}
          showPrivacyHint={false}
          itemType={itemType}
          initial={drafts[itemType]}
          submitLabel="Save"
          onDraftChange={(draft) =>
            setDrafts((old) => ({ ...old, [itemType]: draft }))
          }
          pending={save.isPending}
          error={save.isError ? message(save.error) : undefined}
          onSubmit={(input) => save.mutate(input)}
        />
      </section>
    </>
  );
}
