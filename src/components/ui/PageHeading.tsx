import { ArrowLeft } from 'lucide-react';
import { Link } from 'react-router-dom';

export function PageHeading({
  title,
  description,
  backTo = '/library',
  backLabel = 'Your library',
}: {
  title: string;
  description?: string;
  backTo?: string;
  backLabel?: string;
}) {
  return (
    <header className="page-heading page-heading-compact">
      <Link
        className="page-heading-back"
        to={backTo}
        aria-label={backLabel}
        title={backLabel}
      >
        <ArrowLeft size={22} aria-hidden="true" />
      </Link>
      <h1>
        {title}
        <span className="gold">.</span>
      </h1>
      {description && <p className="muted">{description}</p>}
    </header>
  );
}
