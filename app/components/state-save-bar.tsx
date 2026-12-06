import { useEffect, useRef } from "react";
import { useNavigation } from "react-router";
import { SaveBar } from "@shopify/app-bridge-react";

/**
 * Shopify's contextual save bar for pages whose values live in React state
 * (modals, pickers, rows). It is open while the page differs from what was
 * last saved, so every change shows it - not only native form fields.
 */
export function StateSaveBar({
  id,
  dirty,
  onSave,
  onDiscard,
}: {
  id: string;
  dirty: boolean;
  onSave: () => void;
  onDiscard: () => void;
}) {
  const saving = useNavigation().state === "submitting";
  return (
    <SaveBar id={id} open={dirty} discardConfirmation>
      <button {...{ variant: "primary" }} onClick={onSave} {...(saving ? { loading: "" } : {})} />
      <button onClick={onDiscard} disabled={saving} />
    </SaveBar>
  );
}

/**
 * Calls `apply` with fresh loader data after a save (the server may normalize
 * values), so the page and the saved state match again and the bar closes.
 */
export function useResyncOnLoad<T>(loaded: T, apply: (value: T) => void) {
  const key = JSON.stringify(loaded);
  const last = useRef(key);
  useEffect(() => {
    if (key !== last.current) {
      last.current = key;
      apply(JSON.parse(key) as T);
    }
    // Only fresh loader data should trigger this, not a new `apply` function.
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
}
