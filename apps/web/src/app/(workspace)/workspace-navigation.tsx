"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useRef } from "react";
import { sectionIds, sections, type Section } from "./sections";

const mobileLinks = [
  ["overview", "Home"],
  ["accounts", "Accounts"],
  ["transactions", "Activity"],
] as const;
const moreSections = sectionIds.filter(
  (section) => !mobileLinks.some(([id]) => id === section),
);

export function WorkspaceNavigation() {
  const pathname = usePathname();
  const section = pathname.split("/")[1] || "overview";
  const more = useRef<HTMLDivElement>(null);

  function sectionLink(id: Section, label: string) {
    return (
      <Link
        href={`/${id}`}
        aria-current={section === id ? "page" : undefined}
        onNavigate={() => more.current?.hidePopover()}
      >
        {label}
      </Link>
    );
  }

  return (
    <>
      <aside className="workspace-sidebar">
        <Link href="/overview" className="workspace-brand">
          paisa360
        </Link>
        <p className="workspace-caption">Personal finance</p>
        <nav aria-label="Primary" className="workspace-section-links">
          {sectionIds.map((id) => (
            <div key={id}>{sectionLink(id, sections[id])}</div>
          ))}
        </nav>
        <p className="workspace-caption">Demo workspace</p>
      </aside>
      <nav aria-label="Primary" className="workspace-mobile-nav">
        {mobileLinks.map(([id, label]) => (
          <div key={id}>{sectionLink(id, label)}</div>
        ))}
        <button
          type="button"
          popoverTarget="workspace-more"
          data-active={moreSections.some((id) => id === section)}
        >
          More
        </button>
        <div
          ref={more}
          id="workspace-more"
          popover="auto"
          className="workspace-more workspace-section-links"
        >
          {moreSections.map((id) => (
            <div key={id}>{sectionLink(id, sections[id])}</div>
          ))}
        </div>
      </nav>
    </>
  );
}
