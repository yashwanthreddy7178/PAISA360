import type { ReactNode } from "react";
import { WorkspaceNavigation } from "./_shell/workspace-navigation";
import { Brand } from "./_shell/brand";

/**
 * The workspace frame. On a desktop: the sidebar and the page. On a phone: a header,
 * the page, and a bottom bar of links.
 */
export default function WorkspaceLayout({ children }: { children: ReactNode }) {
  return (
    <div className="grid min-h-dvh grid-cols-[224px_minmax(0,1fr)] items-start bg-muted scheme-light max-md:grid-cols-1 max-md:grid-rows-[auto_1fr_auto] max-md:gap-4 max-md:px-4 max-md:pt-7 max-md:pb-4.5">
      <a
        href="#workspace-content"
        className="fixed top-2 left-2 z-2 -translate-y-[150%] rounded-lg bg-card px-3 py-2 focus:translate-y-0"
      >
        Skip to content
      </a>
      <header className="hidden items-center justify-between text-xs font-medium text-muted-foreground max-md:flex">
        <Brand className="text-[23px]" />
        <span>USD / INR</span>
      </header>
      <WorkspaceNavigation />
      <main
        id="workspace-content"
        className="px-8 py-7 max-md:row-start-2 max-md:p-0"
        tabIndex={-1}
      >
        {children}
      </main>
    </div>
  );
}
