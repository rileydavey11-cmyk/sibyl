"use client";

import dynamic from "next/dynamic";
export type { GenUiAction } from "./GenUiView";

// Plain text, the composer and section navigation never need the chart library.
export const GenUiView = dynamic(() => import("./GenUiView").then((module) => module.GenUiView), {
  loading: () => <span role="status">Loading visual…</span>
});
