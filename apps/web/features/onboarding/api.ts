"use client";

// Only the essential account setup checks remain.
import type { OnboardingView, SignupOptionsView } from "@open-gpt-live/protocol";
import { gatewayRequest } from "../../lib/gateway-http";

export function fetchOnboarding(): Promise<OnboardingView> {
  return gatewayRequest<OnboardingView>("/api/onboarding");
}

let signupOptions: Promise<SignupOptionsView | null> | null = null;

/** Hosted or self-hosted, and which sign-in methods exist (null: the gateway predates sign-up). Cached per page. */
export function fetchSignupOptions(): Promise<SignupOptionsView | null> {
  signupOptions ??= gatewayRequest<SignupOptionsView>("/api/signup/options", { workspaceId: null, ownerToken: null }).catch(() => {
    signupOptions = null;
    return null;
  });
  return signupOptions;
}
