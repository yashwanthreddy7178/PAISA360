import { sections, type Section } from "./sections";

export function WorkspacePage({ section }: { section: Section }) {
  const title = sections[section];

  return (
    <header className="workspace-page-header">
      <h1 className="font-semibold">{title}</h1>
      <p>Demo workspace</p>
    </header>
  );
}
