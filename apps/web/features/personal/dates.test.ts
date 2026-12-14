import { expect, test } from "vitest";
import { day, onDate, overlaps, weekStart, dayBlocks } from "./dates";

test("midnight boundaries, all-day events and overlapping events", () => {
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

test("week starts on Monday and handles year changes", () => {
  expect(weekStart(new Date(2027, 0, 3, 19))).toEqual(new Date(2026, 11, 28));
  expect(weekStart(new Date(2027, 0, 4, 12))).toEqual(new Date(2027, 0, 4));
});
test("overlap lanes are reused and a later meeting gets its full width", () => {
  const date = new Date(2026, 11, 14);
  const at = (h: number) => +date + h * 3600000;
  const items = [
    [15, 16],
    [15.5, 17],
    [16, 17],
    [17, 18]
  ].map(([a, b], i) => ({
    id: String(i),
    title: "Meeting",
    note: "",
    start: at(a!),
    end: at(b!)
  }));
  expect(dayBlocks(items.reverse(), date).map((b) => [b.start, b.end, b.lane, b.lanes])).toEqual([
    [900, 960, 0, 2],
    [930, 1020, 1, 2],
    [960, 1020, 0, 2],
    [1020, 1080, 0, 1]
  ]);
});
test("overnight blocks are clipped to local days and all-day events stay off the time grid", () => {
  const date = new Date(2026, 11, 14);
  const e = {
    id: "late",
    title: "Shift",
    note: "",
    start: +new Date(2026, 11, 14, 23, 30),
    end: +new Date(2026, 11, 15, 1)
  };
  expect(dayBlocks([e, { ...e, allDay: true }], date)).toMatchObject([{ start: 1410, end: 1440 }]);
  expect(dayBlocks([e], day(date, 1))).toMatchObject([{ start: 0, end: 60 }]);
});
test("wall-clock alignment survives the New Zealand daylight saving change", () => {
  const date = new Date(2026, 8, 27);
  const e = {
    id: "sun",
    title: "Sunday catch-up",
    note: "",
    start: +new Date(2026, 8, 27, 9),
    end: +new Date(2026, 8, 27, 10)
  };
  expect(day(weekStart(date), 7)).toEqual(new Date(2026, 8, 28));
  expect(dayBlocks([e], date)).toMatchObject([{ start: 540, end: 600 }]);
});
