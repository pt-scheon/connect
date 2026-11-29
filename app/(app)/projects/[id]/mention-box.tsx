"use client";

import { forwardRef, useId, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from "react";

/* The team chat's message box, with @mentions limited to the team. Picking a teammate inserts "@Name" and notes the
   pick; when the message is sent, toTokens turns picked names into ids ("@[12]"), which is what the server stores.
   "@team" mentions everyone on the team. A name typed without picking stays plain text. */

export type Who = { id: number; name: string };
export type Picks = Map<string, number | "team">;

const plain = (n: string) => n.replace(/ \(fake\)$/, "");
/* The label inserted for each teammate: their first name, or their full name when two share a first name. */
export function labelsFor(team: Who[]): Map<number, string> {
  const first = (n: string) => plain(n).split(" ")[0];
  const count = new Map<string, number>();
  for (const u of team) count.set(first(u.name).toLowerCase(), (count.get(first(u.name).toLowerCase()) ?? 0) + 1);
  return new Map(team.map((u) => [u.id, (count.get(first(u.name).toLowerCase()) ?? 0) > 1 ? plain(u.name) : first(u.name)]));
}
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const END = "(?=$|[\\s.,!?;:)\\]'\"])";
export function toTokens(text: string, picks: Picks): string {
  let out = text;
  for (const [label, id] of [...picks.entries()].sort((a, b) => b[0].length - a[0].length))
    out = out.replace(new RegExp(`@${escapeRe(label)}${END}`, "g"), id === "team" ? "@[team]" : `@[${id}]`);
  return out.replace(new RegExp(`(^|[\\s(])@team${END}`, "g"), "$1@[team]");
}
/* For editing a sent message: its tokens shown as "@Name" again, with the picks that turn them back into tokens. */
export function fromTokens(text: string, labels: Map<number, string>, names: Record<number, string>): { text: string; picks: Picks } {
  const picks: Picks = new Map();
  const out = text.replace(/@\[(team|\d{1,9})\]/g, (_, x: string) => {
    if (x === "team") { picks.set("team", "team"); return "@team"; }
    const id = Number(x), label = labels.get(id) ?? plain(names[id] ?? "someone");
    picks.set(label, id);
    return `@${label}`;
  });
  return { text: out, picks };
}

type Option = { id: number | "team"; label: string; hint: string };

export const MentionBox = forwardRef<HTMLTextAreaElement, {
  value: string; onChange: (v: string) => void; onKeyDown: (e: React.KeyboardEvent<HTMLTextAreaElement>) => void;
  team: Who[]; picks: React.MutableRefObject<Picks>; placeholder: string; label: string; disabled?: boolean;
  onPaste?: (e: React.ClipboardEvent<HTMLTextAreaElement>) => void;
}>(function MentionBox({ value, onChange, onKeyDown, team, picks, placeholder, label, disabled, onPaste }, outer) {
  const box = useRef<HTMLTextAreaElement>(null);
  useImperativeHandle(outer, () => box.current!);
  const [q, setQ] = useState<null | { text: string; at: number; end: number }>(null);
  const [sel, setSel] = useState(0);
  const id = useId();
  const labels = useMemo(() => labelsFor(team), [team]);
  // After a pick, the cursor goes right after the inserted name as soon as the new text is on screen, before the
  // next key is handled, so fast typing never lands in the wrong place.
  const caretAfter = useRef<number | null>(null);
  useLayoutEffect(() => {
    if (caretAfter.current == null || !box.current) return;
    box.current.setSelectionRange(caretAfter.current, caretAfter.current);
    caretAfter.current = null;
  }, [value]);

  const options: Option[] = useMemo(() => {
    if (!q) return [];
    const s = q.text.toLowerCase();
    const people = team.filter((u) => plain(u.name).toLowerCase().split(" ").some((w) => w.startsWith(s)) || plain(u.name).toLowerCase().startsWith(s))
      .slice(0, 6).map((u) => ({ id: u.id, label: labels.get(u.id)!, hint: plain(u.name) }));
    return "team".startsWith(s) ? [...people, { id: "team" as const, label: "team", hint: "Everyone on the team" }] : people;
  }, [q, team, labels]);

  // What is being typed after an "@" right before the cursor, if anything.
  const look = (el: HTMLTextAreaElement) => {
    const caret = el.selectionStart ?? el.value.length;
    const m = el.value.slice(0, caret).match(/(^|\s)@([^\s@]{0,30})$/);
    if (m) { setQ({ text: m[2], at: caret - m[2].length - 1, end: caret }); setSel(0); } else setQ(null);
  };
  const pick = (o: Option) => {
    if (!q) return;
    const insert = `@${o.label} `;
    const next = value.slice(0, q.at) + insert + value.slice(q.end);
    picks.current.set(o.label, o.id);
    caretAfter.current = q.at + insert.length;
    onChange(next);
    setQ(null);
    box.current?.focus();
  };
  const open = !!q && options.length > 0;

  return (
    <div className="mention-wrap">
      {open && (
        <ul className="mention-list" role="listbox" id={`${id}-list`} aria-label="Mention someone">
          {options.map((o, i) => (
            <li key={String(o.id)} id={`${id}-o${i}`} role="option" aria-selected={i === sel} className={i === sel ? "on" : undefined}
              onMouseDown={(e) => { e.preventDefault(); pick(o); }} onMouseEnter={() => setSel(i)}>
              <b>@{o.label}</b> <span className="small muted">{o.hint}</span>
            </li>
          ))}
        </ul>
      )}
      <textarea ref={box} rows={1} value={value} maxLength={2000} placeholder={placeholder} aria-label={label} disabled={disabled}
        aria-autocomplete="list" aria-controls={open ? `${id}-list` : undefined}
        aria-activedescendant={open ? `${id}-o${sel}` : undefined}
        onChange={(e) => { onChange(e.target.value); look(e.target); }}
        onClick={(e) => look(e.currentTarget)}
        onBlur={() => setTimeout(() => setQ(null), 120)}
        onPaste={onPaste}
        onKeyDown={(e) => {
          if (open) {
            if (e.key === "ArrowDown") { e.preventDefault(); setSel((sel + 1) % options.length); return; }
            if (e.key === "ArrowUp") { e.preventDefault(); setSel((sel - 1 + options.length) % options.length); return; }
            if ((e.key === "Enter" || e.key === "Tab") && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); pick(options[sel]); return; }
            if (e.key === "Escape") { e.preventDefault(); setQ(null); return; }
          }
          onKeyDown(e);
        }} />
    </div>
  );
});
