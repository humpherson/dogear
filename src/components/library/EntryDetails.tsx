import type { ReactNode } from 'react';

export function EntryDetails({
  cover,
  label,
  title,
  primary = false,
  children,
  actions,
  metadata,
}: {
  cover: ReactNode;
  label: string;
  title: string;
  primary?: boolean;
  children: ReactNode;
  actions?: ReactNode;
  metadata?: ReactNode;
}) {
  const Heading = primary ? 'h1' : 'h2';
  return (
    <section
      className={`book-details entry-details ${primary ? 'saved-entry' : 'selected-entry'}`}
    >
      {cover}
      <div className="entry-identity">
        <p className="eyebrow">{label}</p>
        <Heading>{title}</Heading>
        <div className="entry-description muted">{children}</div>
        {actions && <div className="entry-actions">{actions}</div>}
      </div>
      {metadata && <div className="entry-metadata">{metadata}</div>}
    </section>
  );
}
