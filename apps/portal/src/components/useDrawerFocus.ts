import { useEffect, useRef } from "react";

/**
 * Side-panel drawer behaviour.
 *
 * Focus: moves into the drawer when it mounts. A page that shows one record at
 * a time gives the drawer a new `key` on every opening, so each opening mounts a
 * new drawer and focus moves again. A key per record is not enough: opening the
 * record already showing would change nothing and leave focus on the control
 * that opened it, where Escape does not reach the drawer.
 *
 * When the drawer goes away, focus returns to the control that opened it (or to
 * the page's main region if that control no longer exists), but only if closing
 * left focus nowhere: focus the user has already moved to another control is
 * never taken back.
 *
 * Escape: closes the drawer when the key press comes from inside it, or when no
 * other control has focus (the event target contains the drawer, as the page
 * body does). Escape pressed in a search box or in any other control outside
 * the drawer belongs to that control and is ignored here.
 */
export function useDrawerFocus(onClose: () => void) {
  const ref = useRef<HTMLElement | null>(null);
  const close = useRef(onClose);
  close.current = onClose;
  const opener = useRef<HTMLElement | null>(null);

  useEffect(() => {
    const drawer = ref.current;
    const active = document.activeElement;
    // Focus that is already inside the drawer (an effect re-run) keeps the opener found earlier.
    if (active instanceof HTMLElement && active !== document.body && !drawer?.contains(active)) {
      opener.current = active;
    }
    drawer?.focus();

    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      const current = ref.current;
      const target = event.target;
      if (!current || !(target instanceof Node)) return;
      if (current.contains(target) || target.contains(current)) close.current();
    }
    document.addEventListener("keydown", onKeyDown);

    return () => {
      document.removeEventListener("keydown", onKeyDown);
      const focused = document.activeElement;
      if (focused && focused !== document.body) return;
      // The opener can be gone by now (its row no longer matches a filter): the
      // page's main region then takes focus, so it still does not drop to the body.
      if (opener.current?.isConnected) opener.current.focus();
      else document.querySelector<HTMLElement>("main")?.focus({ preventScroll: true });
    };
  }, []);

  return ref;
}
