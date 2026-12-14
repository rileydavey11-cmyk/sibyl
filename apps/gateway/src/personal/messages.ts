import { createHash } from "node:crypto";

export function accountKey(...parts: string[]) {
  return createHash("sha256").update(JSON.stringify(parts)).digest("hex").slice(0, 32);
}

export function focus(sender: string, subject: string, labels: string[], priority?: string, classification?: string) {
  if (labels.some((l) => ["IMPORTANT", "STARRED", "CATEGORY_PERSONAL"].includes(l)) || priority === "high")
    return true;
  if (classification) return classification === "focused";
  if (
    labels.some((l) => ["CATEGORY_PROMOTIONS", "CATEGORY_SOCIAL", "CATEGORY_FORUMS"].includes(l)) ||
    priority === "low"
  )
    return false;
  return !/newsletters?|unsubscribe|no[._-]?reply|digest|\bsale\b|\boff(er|ers)\b/i.test(sender + " " + subject);
}
