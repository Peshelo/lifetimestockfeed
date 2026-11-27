"use client";

export function PageHeader({
  eyebrow,
  title,
  meta,
  actions,
}: {
  eyebrow?: string;
  title: string;
  meta?: React.ReactNode;
  actions?: React.ReactNode;
}) {
  return (
    <header className="brms-page-header">
      <div>
        {eyebrow && <div className="brms-page-header__eyebrow">{eyebrow}</div>}
        <h1>{title}</h1>
        {meta && <div className="brms-page-header__meta">{meta}</div>}
      </div>
      {actions && <div className="brms-page-header__actions">{actions}</div>}
    </header>
  );
}
