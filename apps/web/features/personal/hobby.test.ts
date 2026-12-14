import { expect, test } from "vitest";
import { artistDivider, hobbyNotes, hobbyCron, hobbySchedule } from "./hobby";

test.each(["0 * * * *", "15 7 * * *", "0 0 * * 1-5", "30 16 * * 0", "0 6 * * 2", "*/15 7-19 * * 1-5"])(
  "editing hobby notes preserves %s",
  (cron) => {
    const { frequency, time, weekday } = hobbySchedule(cron);
    expect(hobbyCron(frequency, time, weekday, cron)).toBe(cron);
  }
);
test("changing the schedule to Sunday evening", () => {
  expect(hobbyCron("weekly", "21:05", "0", "0 * * * *")).toBe("5 21 * * 0");
});

test("band names remain separately editable after changing the AI notes", () => {
  const notes = "Check Auckland shows only";
  const artists = "Artist A\nArtist B";
  expect(hobbyNotes(notes + artistDivider + artists)).toEqual({ notes, artists });
  expect(hobbyNotes(notes)).toEqual({ notes, artists: "" });
});
