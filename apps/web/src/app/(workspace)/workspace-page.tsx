import { sections, type Section } from "./sections";

export function WorkspacePage({ section }: { section: Section }) {
  const title = sections[section];

  return (
    <header className="workspace-page-header">
      <h1 className="font-semibold">
        {section === "overview" ? (
          <>
            <span className="workspace-desktop-title">
              Your financial overview
            </span>
            <span className="workspace-mobile-title">{title}</span>
          </>
        ) : (
          title
        )}
      </h1>
      <p>Demo workspace</p>
    </header>
  );
}
