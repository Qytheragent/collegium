import type { ReactNode } from "react";

export function Legal({ title, children }: { title: string; children: ReactNode }) {
  return (
    <article>
      <div className="page-head">
        <h1 className="t-h1">{title}</h1>
        <p className="t-small mt-4 text-muted">Draft. Have a lawyer review these terms before launch.</p>
      </div>
      <div className="measure prose-plain mt-12">{children}</div>
    </article>
  );
}
