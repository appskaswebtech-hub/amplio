/**
 * Dev helpers: report runtime errors to the app server (logs/extensions.log)
 * and show them on screen while developing against a tunnel URL.
 */
import { Component } from "preact";
import { APP_URL } from "./config.js";

export const IS_DEV = /trycloudflare\.com|ngrok|localhost/.test(APP_URL);

export function reportError(where, error) {
  const payload = {
    where,
    target: safe(() => shopify.extension.target),
    message: String(error?.message || error),
    stack: String(error?.stack || "").slice(0, 1500),
  };
  console.error("[Amplio]", where, error);
  if (!IS_DEV) return;
  try {
    fetch(`${APP_URL}/api/client-log`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }).catch(() => {});
  } catch {
    /* fetch itself not allowed */
  }
}

function safe(fn) {
  try {
    return fn();
  } catch {
    return null;
  }
}

/** Catches render errors so one bug doesn't blank the whole block. */
export class ErrorBoundary extends Component {
  state = { error: null };

  componentDidCatch(error) {
    reportError("render", error);
    this.setState({ error });
  }

  render() {
    if (!this.state.error) return this.props.children;
    if (!IS_DEV) return null;
    return (
      <s-banner tone="critical" heading="Amplio error (dev only)">
        <s-text>{String(this.state.error?.message || this.state.error)}</s-text>
      </s-banner>
    );
  }
}

/** Dev-only breadcrumb, e.g. to confirm the extension started at all. */
export function devLog(where, data = {}) {
  if (!IS_DEV) return;
  try {
    fetch(`${APP_URL}/api/client-log`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ where, target: safe(() => shopify.extension.target), ...data }),
    }).catch(() => {});
  } catch {
    /* ignore */
  }
}
