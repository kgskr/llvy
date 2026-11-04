import { StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import { TournamentForm } from "../../../src/app/(app)/tournaments/forms";
import { fixture, type TournamentValues } from "./actions";

declare global {
  interface Window {
    tournamentFormFixture: typeof fixture;
  }
}
window.tournamentFormFixture = fixture;

const initialValues: TournamentValues = {
  id: "cup",
  name: "Original cup",
  startsOn: "2026-11-03",
  endsOn: null,
  status: "completed",
};

function App() {
  const mode = new URLSearchParams(location.search).get("mode");
  const [initial, setInitial] = useState(
    mode === "create" ? undefined : initialValues,
  );
  useEffect(() => {
    fixture.onSaved = (saved) => {
      if (mode === "create") return;
      // These explicitly synthetic response cases exercise prop synchronization;
      // they do not claim that the real server rewrites tournament names.
      const response =
        mode === "mock-same"
          ? initialValues
          : mode?.startsWith("mock-")
            ? { ...saved, name: "Name supplied by mock response" }
            : saved;
      fixture.applyServerProps = () => flushSync(() => setInitial(response));
      if (mode !== "after" && mode !== "mock-after") fixture.applyServerProps();
    };
    return () => {
      fixture.onSaved = null;
    };
  }, [mode]);
  return (
    <main>
      <TournamentForm initial={initial} />
    </main>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
