"use client";
import {
  createContext,
  useActionState,
  useContext,
  useState,
  type ReactNode,
} from "react";
import type { TournamentActionState } from "./actions";

const NoticeContext = createContext<
  ((state: TournamentActionState) => void) | null
>(null);

/** React's action reset runs during commit, when synthetic events can be
 * disabled. A native listener keeps all inputs intact on validation failure;
 * the revision or successful-save key supplies fresh inputs after saving. */
export function preserveTournamentFormInputs(form: HTMLFormElement | null) {
  if (!form) return;
  const preventReset = (event: Event) => event.preventDefault();
  form.addEventListener("reset", preventReset);
  return () => form.removeEventListener("reset", preventReset);
}

export function TournamentFeedbackProvider({
  children,
}: {
  children: ReactNode;
}) {
  const [notice, setNotice] = useState<TournamentActionState>(null);
  return (
    <NoticeContext.Provider value={setNotice}>
      <p role="status" className="muted">
        {notice?.message}
      </p>
      {children}
    </NoticeContext.Provider>
  );
}

export function useTournamentAction(
  action: (
    previous: TournamentActionState,
    form: FormData,
  ) => Promise<TournamentActionState>,
) {
  const notify = useContext(NoticeContext);
  const [state, dispatch, pending] = useActionState(
    async (previous: TournamentActionState, form: FormData) => {
      notify?.(null);
      const next = await action(previous, form);
      if (next?.status === "success") notify?.(next);
      return next;
    },
    null,
  );
  return [
    notify && state?.status === "success" ? null : state,
    dispatch,
    pending,
  ] as const;
}
