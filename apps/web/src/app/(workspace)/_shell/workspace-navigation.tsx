"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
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
  const [moreOpen, setMoreOpen] = useState(false);

  function sectionLink(id: Section, label: string) {
    return (
      <Link
        href={`/${id}`}
        aria-current={section === id ? "page" : undefined}
        onNavigate={() => setMoreOpen(false)}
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
      </aside>
      <nav aria-label="Primary" className="workspace-mobile-nav">
        {mobileLinks.map(([id, label]) => (
          <div key={id}>{sectionLink(id, label)}</div>
        ))}
        <Popover open={moreOpen} onOpenChange={setMoreOpen}>
          <PopoverTrigger asChild>
            <Button
              variant="ghost"
              data-active={moreSections.some((id) => id === section)}
            >
              More
            </Button>
          </PopoverTrigger>
          <PopoverContent
            side="top"
            align="end"
            className="workspace-section-links grid w-56 gap-2 p-2"
          >
            {moreSections.map((id) => (
              <div key={id}>{sectionLink(id, sections[id])}</div>
            ))}
          </PopoverContent>
        </Popover>
      </nav>
    </>
  );
}
