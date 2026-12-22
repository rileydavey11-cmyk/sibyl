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
  backups?: Partial<Record<Exclude<Activity,"test">,string>>;
  choices: Record<keyof typeof activityNames, string>;
  fallback: boolean;
  resetDay: number;
};
export type ComputerUsage = {
  waiting: boolean;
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

export type AIUsageReport = {
  start: number;
  checked: number;
  trackingSince: number;
  requests: {activity: Activity; model: string; count: number; backup: number}[];
  factory?: {
    credits: number | null;
    reported: number;
    sessions: number;
    partial: boolean;
    older: number;
  };
};

export type PlanWindow = {usedPercent:number; reset:number|null; unlimited:boolean};
export type PlanPool = Record<"fiveHour"|"weekly"|"monthly", PlanWindow|null>;
export type FactoryLimits = {standard:PlanPool; core:PlanPool; checked:number};
