export type TakeView = "chat" | "analysis" | "compare";

const views = [
  { id: "chat", label: "Chat" },
  { id: "analysis", label: "Analysis" },
  { id: "compare", label: "Compare" },
] as const;

export function TakeNavigation({ view, onChange, hasComparison = true }: {
  view: TakeView;
  onChange: (view: TakeView) => void;
  hasComparison?: boolean;
}) {
  return (
    <nav className="project-take-rail" aria-label="Take views">
      {views.filter(({ id }) => id !== "compare" || hasComparison).map(({ id, label }) => (
        <button type="button" key={id} aria-pressed={view === id} onClick={(event) => {
          onChange(id);
          event.currentTarget.closest(".project-take-layout")?.scrollIntoView({ block: "start" });
        }}>{label}</button>
      ))}
    </nav>
  );
}
