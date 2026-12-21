import type { Frame } from "../types";

export function newFilter() {
  return { keyword: "", exclude: "", kind: "", from: "", to: "" };
}

const times = new WeakMap<Frame, string>();
const text = new WeakMap<Frame, string>();
function clock(frame: Frame) {
  let result = times.get(frame);
  if (!result) {
    result = new Date(frame.ts).toTimeString().slice(0, 8);
    times.set(frame, result);
  }
  return result;
}

/** Local time of day, inclusive. A range crossing midnight wraps. */
export function timeRange(from: string, to: string) {
  const start = from.length === 5 ? from + ":00" : from;
  const end = to.length === 5 ? to + ":59" : to;
  return (time: string) => start && end && start > end
    ? time >= start || time <= end
    : (!start || time >= start) && (!end || time <= end);
}

export function makeFilter(filter: ReturnType<typeof newFilter>) {
  const { kind, from, to } = filter;
  const include = filter.keyword.trim().toLowerCase();
  const exclude = filter.exclude.trim().toLowerCase();
  const inRange = timeRange(from, to);
  if (!(kind || include || exclude || from || to)) return (frames: Frame[]) => frames;
  const matches = (f: Frame) => {
    if (kind === "error" ? !/ERROR|NO CARRIER|BUSY|NO ANSWER/i.test(f.text)
        : kind && kind !== f.dir && kind !== f.kind) return false;
    if ((from || to) && !inRange(clock(f))) return false;
    if (!include && !exclude) return true;
    let value = text.get(f);
    if (value === undefined) {
      value = (f.hex ?? f.text).toLowerCase();
      text.set(f, value);
    }
    return (!include || value.includes(include)) && (!exclude || !value.includes(exclude));
  };
  const results = new WeakMap<Frame, boolean>();
  return (frames: Frame[]) => frames.filter(f => {
    const cached = results.get(f);
    if (cached !== undefined) return cached;
    const result = matches(f);
    results.set(f, result);
    return result;
  });
}

export function highlight(value: string, keyword: string) {
  const term = keyword.trim();
  if (!term) return [value];
  const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  // Avoid thousands of spans on a pathological single-line dump.
  const parts = value.split(new RegExp("(" + escaped + ")", "gi"), 201);
  if (parts.length === 201) parts[200] += value.slice(parts.join("").length);
  return parts;
}

export function canCompare(command: string) {
  return /^(?:AT|ATI|AT\+(?:CSQ|CESQ|CGMI|CGMM|CGMR|(?:CPIN|CREG|CEREG|CGREG|COPS|CFUN|CGATT)\?))$/i.test(command);
}
