import type { ReactNode } from "react";

export function Card({
  children,
  className = "",
  chamfer = false,
  as: Tag = "div",
}: {
  children: ReactNode;
  className?: string;
  chamfer?: boolean;
  as?: "div" | "section" | "article" | "li";
}) {
  return (
    <Tag className={`glass rounded-3xl p-5 sm:p-6 ${chamfer ? "chamfer rounded-none" : ""} ${className}`}>{children}</Tag>
  );
}

export function SectionTitle({ eyebrow, title, children }: { eyebrow?: string; title: ReactNode; children?: ReactNode }) {
  return (
    <div className="mb-5">
      {eyebrow ? <p className="label-mono mb-2 text-soft">{eyebrow}</p> : null}
      <h1 className="font-display text-2xl font-bold leading-tight sm:text-3xl">{title}</h1>
      {children ? <p className="mt-2 max-w-2xl text-soft">{children}</p> : null}
    </div>
  );
}
