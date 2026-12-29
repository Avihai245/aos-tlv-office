"use client";

import { useState } from "react";

const unlines = (s: string) => s.split("\n").map((x) => x.trim()).filter(Boolean);

export function Field({ id, label, children, hint }: { id: string; label: string; children: React.ReactNode; hint?: string }) {
  return (
    <div className="fld">
      <label htmlFor={id}>{label}</label>
      {children}
      {hint && <small>{hint}</small>}
    </div>
  );
}

/** A list edited as text, one item per line. Keeps what was typed (spaces, a new empty line) while the parent gets the clean list. */
export function LinesInput({ id, value, onChange, dir, rows = 4 }: { id: string; value: string[]; onChange: (next: string[]) => void; dir?: "ltr"; rows?: number }) {
  const [text, setText] = useState(value.join("\n"));
  if (unlines(text).join("\n") !== unlines(value.join("\n")).join("\n")) setText(value.join("\n"));
  return (
    <textarea
      id={id}
      className="in"
      dir={dir}
      rows={rows}
      value={text}
      onChange={(e) => {
        setText(e.target.value);
        onChange(unlines(e.target.value));
      }}
    />
  );
}
