import { expect, test } from "vitest";
import { day, onDate, overlaps } from "./dates";

test("midnight boundaries, all-day events and overlapping tasks", () => {
  const d = new Date(2026, 11, 31);
  const e = { title: "Workshop", note: "", start: +d, end: +day(d, 1), id: "a" };
  const b = { ...e, start: e.end - 1, end: e.end + 1, id: "b" };
  expect(onDate([e, b], day(d, 1))).toEqual([b]);
  expect(overlaps(e, [e, b])).toBe(true);
  expect(overlaps(e, [e, { ...b, start: e.end }])).toBe(false);
  expect(onDate([{ ...e, allDay: true, start: Date.UTC(2026, 11, 31), end: Date.UTC(2027, 0, 1) }], d)).toHaveLength(
    1
  );
});
