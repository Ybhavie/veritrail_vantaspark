"use client";

export function Tabs<T extends string>({
  tabs,
  value,
  onChange,
  label,
}: {
  tabs: { value: T; label: string; count?: number }[];
  value: T;
  onChange: (v: T) => void;
  label: string;
}) {
  return (
    <div role="tablist" aria-label={label} className="glass no-scrollbar inline-flex max-w-full gap-1 overflow-x-auto rounded-full p-1">
      {tabs.map((t) => {
        const active = t.value === value;
        return (
          <button
            key={t.value}
            role="tab"
            aria-selected={active}
            onClick={() => onChange(t.value)}
            className={`min-h-10 shrink-0 rounded-full px-4 text-sm font-semibold transition ${
              active ? "bg-accent text-white" : "text-soft hover:text-white"
            }`}
          >
            {t.label}
            {typeof t.count === "number" ? <span className="ml-2 opacity-80">{t.count}</span> : null}
          </button>
        );
      })}
    </div>
  );
}
