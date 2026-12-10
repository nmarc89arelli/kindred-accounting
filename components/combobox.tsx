"use client";

import { useEffect, useRef, useState } from "react";

export type ComboOption = { id: string; name: string };

// Every typed word has to appear somewhere in the name, in any order, so
// "vol" finds "Ministry & Operations:Volunteer Appreciation" and
// "appr vol" finds it too. Names where a word starts with what was typed
// sort ahead of mid-word hits; otherwise the original order is kept.
export function filterOptions<T extends ComboOption>(options: T[], query: string): T[] {
  const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (terms.length === 0) return options;
  const scored: { o: T; score: number; i: number }[] = [];
  options.forEach((o, i) => {
    const name = o.name.toLowerCase();
    if (!terms.every((t) => name.includes(t))) return;
    const words = name.split(/[^a-z0-9]+/).filter(Boolean);
    const score = terms.filter((t) => words.some((w) => w.startsWith(t))).length;
    scored.push({ o, score, i });
  });
  scored.sort((a, b) => b.score - a.score || a.i - b.i);
  return scored.map((s) => s.o);
}

export function Combobox({
  options,
  value,
  onChange,
  placeholder,
  ariaLabel,
  allowNone,
  disabled,
}: {
  options: ComboOption[];
  value: string;
  onChange: (id: string) => void;
  placeholder: string;
  ariaLabel: string;
  allowNone?: boolean;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const [pos, setPos] = useState<{ top: number; left: number; width: number; up: boolean } | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const popRef = useRef<HTMLDivElement>(null);

  const selected = options.find((o) => o.id === value) ?? null;
  const filtered = filterOptions(options, query);

  function openPop() {
    const el = inputRef.current;
    if (!el || disabled) return;
    const r = el.getBoundingClientRect();
    const up = r.bottom + 272 > window.innerHeight && r.top > 280;
    setPos({
      top: up ? r.top : r.bottom + 4,
      left: r.left,
      width: Math.max(r.width, 260),
      up,
    });
    setQuery("");
    setActive(0);
    setOpen(true);
  }

  function pick(id: string) {
    onChange(id);
    setOpen(false);
    inputRef.current?.blur();
  }

  useEffect(() => {
    if (!open) return;
    function onDown(e: MouseEvent) {
      const t = e.target as Node;
      if (!popRef.current?.contains(t) && !inputRef.current?.contains(t)) {
        setOpen(false);
      }
    }
    function onAway() {
      setOpen(false);
    }
    // The popup is position: fixed, so it has to close when the page behind
    // it scrolls. Scrolling the option list itself must not close it.
    function onScroll(e: Event) {
      if (popRef.current?.contains(e.target as Node)) return;
      setOpen(false);
    }
    document.addEventListener("mousedown", onDown);
    window.addEventListener("resize", onAway);
    window.addEventListener("scroll", onScroll, true);
    return () => {
      document.removeEventListener("mousedown", onDown);
      window.removeEventListener("resize", onAway);
      window.removeEventListener("scroll", onScroll, true);
    };
  }, [open]);

  function onKey(e: React.KeyboardEvent) {
    if (!open && (e.key === "ArrowDown" || e.key === "Enter")) {
      e.preventDefault();
      openPop();
      return;
    }
    if (!open) return;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActive((a) => Math.min(a + 1, filtered.length - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((a) => Math.max(a - 1, 0));
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (filtered[active]) pick(filtered[active].id);
    } else if (e.key === "Escape") {
      setOpen(false);
    }
  }

  return (
    <div className="cbx">
      <input
        ref={inputRef}
        type="text"
        role="combobox"
        aria-expanded={open}
        aria-label={ariaLabel}
        placeholder={selected ? selected.name : placeholder}
        className={selected && !open ? "cbx-filled" : ""}
        value={open ? query : selected?.name ?? ""}
        disabled={disabled}
        onFocus={openPop}
        onClick={() => !open && openPop()}
        onChange={(e) => {
          setQuery(e.target.value);
          setActive(0);
          if (!open) openPop();
        }}
        onKeyDown={onKey}
      />
      <span className="cbx-caret" aria-hidden="true">
        <svg viewBox="0 0 16 16" width="12" height="12">
          <path d="M3 6l5 5 5-5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </span>
      {open && pos && (
        <div
          ref={popRef}
          className="cbx-pop"
          style={{
            top: pos.up ? undefined : pos.top,
            bottom: pos.up ? window.innerHeight - pos.top + 4 : undefined,
            left: pos.left,
            width: pos.width,
          }}
          role="listbox"
        >
          {allowNone && (
            <button
              type="button"
              className={`cbx-opt${value === "" ? " sel" : ""}`}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => pick("")}
            >
              None
            </button>
          )}
          {filtered.length === 0 && (
            <div className="cbx-none">No match for &ldquo;{query}&rdquo;</div>
          )}
          {filtered.map((o, i) => (
            <button
              key={o.id}
              type="button"
              role="option"
              aria-selected={o.id === value}
              className={`cbx-opt${i === active ? " act" : ""}${o.id === value ? " sel" : ""}`}
              onMouseDown={(e) => e.preventDefault()}
              onMouseEnter={() => setActive(i)}
              onClick={() => pick(o.id)}
            >
              {o.name}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
