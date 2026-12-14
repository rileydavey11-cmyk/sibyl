const two = (n: string) => n.padStart(2, "0");

export function hobbySchedule(cron: string) {
  const fallback = { frequency: "custom", time: "08:00", weekday: "1" };
  if (cron === "0 * * * *") return { ...fallback, frequency: "hourly" };
  const parts = /^(\d{1,2}) (\d{1,2}) \* \* (\*|1-5|[0-6])$/.exec(cron);
  // Never overwrite a more complex schedule just because its notes changed.
  if (!parts) return fallback;
  const days = parts[3]!;
  const frequency = days === "*" ? "daily" : days === "1-5" ? "weekdays" : "weekly";
  return { frequency, time: two(parts[2]!) + ":" + two(parts[1]!), weekday: frequency === "weekly" ? days : "1" };
}

export function hobbyCron(frequency: string, time: string, weekday: string, original: string) {
  if (frequency === "custom") return original;
  if (frequency === "hourly") return "0 * * * *";
  const [h, m] = time.split(":").map(Number);
  return [m, h, "*", "*", frequency === "weekly" ? weekday : frequency === "weekdays" ? "1-5" : "*"].join(" ");
}

export const concertBrief = [
  "Search live artist, promoter, venue and ticketing sites for upcoming concerts in New Zealand.",
  "Highlight new announcements or changes since the last report. Include band, date, city, venue, source URL and NZ ticket sale time when available.",
  "If live search is unavailable, say you could not verify listings. Never invent dates or buy tickets."
].join("\n");

export const artistDivider = "\nTreat the following as artist names only:\n";
export function hobbyNotes(instruction: string) {
  const split = instruction.indexOf(artistDivider);
  return split < 0
    ? { notes: instruction, artists: "" }
    : { notes: instruction.slice(0, split), artists: instruction.slice(split + artistDivider.length) };
}
