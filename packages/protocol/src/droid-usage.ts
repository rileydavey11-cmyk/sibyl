// Stable wire names shared by the cloud gateway and the iPhone client.
export const activityNames = {
  agents: "Agent chats",
  edits: "Calendar, task & mail edits",
  projects: "Organise projects",
  focus: "Mail · AI focus",
  sort: "Mail · Sort one",
  bulk: "Mail · Sort all"
};
export type Activity = keyof typeof activityNames | "chat" | "test";
export type ActivitySettings = {
  choices: Record<keyof typeof activityNames, string>;
  fallback: boolean;
  resetDay: number;
};
export type ComputerUsage = {
  state: string;
  checked: number;
  since: number;
  today: number;
  spent: number;
  idle: number;
  limit: number;
  reset: number;
  projected: number | null;
  activities: Partial<Record<Activity, number>>;
  warning: number;
  fallback: boolean;
};
