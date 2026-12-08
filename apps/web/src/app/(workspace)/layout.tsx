import type { ReactNode } from "react";
import Link from "next/link";
import "@fontsource-variable/inter";
import { WorkspaceNavigation } from "./_shell/workspace-navigation";
import "./_shell/workspace.css";

export default function WorkspaceLayout({ children }: { children: ReactNode }) {
  return (
    <div className="workspace">
      <a href="#workspace-content" className="workspace-skip">
        Skip to content
      </a>
      <header className="workspace-mobile-header">
        <Link href="/overview" className="workspace-brand">
          paisa360
        </Link>
        <span>USD / INR</span>
      </header>
      <WorkspaceNavigation />
      <main id="workspace-content" className="workspace-content" tabIndex={-1}>
        {children}
      </main>
    </div>
  );
}
