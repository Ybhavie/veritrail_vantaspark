"use client";

import { inputClass } from "@/components/ui/Field";

/** Reads "4,5" or "4.5" as 4.5. Returns null when the text is not a number. */
export function parseTemp(text: string): number | null {
  const t = text.trim().replace(",", ".");
  if (!/^-?\d+(\.\d+)?$/.test(t)) return null;
  return Number(t);
}

// Cool box temperature. Values outside 2 to 8 C are still saved; the server raises an alert.
export default function TempField({ id, value, onChange, label = "Cool box temperature in C", min = 2, max = 8 }: {
  id: string; value: string; onChange: (v: string) => void; label?: string; min?: number; max?: number;
}) {
  const n = parseTemp(value);
  const note =
    value.trim() === "" ? null
    : n === null ? "Type a number, for example 4.5 or 4,5."
    : n < -30 || n > 60 ? "Readings must be between -30 and 60 C. Read the thermometer again."
    : n < min || n > max ? `Outside the safe range of ${min} to ${max} C. It will be saved and an alert raised.`
    : null;
  return (
    <div>
      <label htmlFor={id} className="text-sm text-soft">{label}</label>
      <div className="flex flex-wrap gap-2">
        <input id={id} type="text" inputMode="decimal" autoComplete="off" value={value} onChange={(e) => onChange(e.target.value)}
          aria-describedby={note ? `${id}-note` : undefined} className={`${inputClass} w-28`} />
        <button type="button" onClick={() => onChange((3.5 + Math.random() * 3).toFixed(1))}
          className="min-h-11 rounded-full border border-white/15 px-3 text-sm text-soft hover:text-white">
          Read box sensor (simulated)
        </button>
      </div>
      {note ? <p id={`${id}-note`} className="mt-1 text-sm text-amber">{note}</p> : null}
    </div>
  );
}
