"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Brand } from "./brand";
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

// A section link in the sidebar and in the More menu.
const sidebarLink =
  "flex min-h-10 items-center rounded-lg px-3 text-sm font-medium text-muted-foreground hover:bg-accent hover:text-primary aria-[current=page]:bg-accent aria-[current=page]:font-semibold aria-[current=page]:text-primary";
// A link in the phone's bottom bar, with a 44px touch target.
const mobileLink =
  "inline-flex min-h-11 min-w-11 items-center aria-[current=page]:font-semibold aria-[current=page]:text-primary";

export function WorkspaceNavigation() {
  const pathname = usePathname();
  const section = pathname.split("/")[1] || "overview";
  const [moreOpen, setMoreOpen] = useState(false);

  function sectionLink(id: Section, label: string, className: string) {
    return (
      <Link
        href={`/${id}`}
        aria-current={section === id ? "page" : undefined}
        onNavigate={() => setMoreOpen(false)}
        className={className}
      >
        {label}
      </Link>
    );
  }

  return (
    <>
      <aside
        data-slot="workspace-sidebar"
        className="grid gap-2 bg-card px-4.5 py-6.5 max-md:hidden"
      >
        <Brand />
        <p className="text-[10px] leading-[normal] font-semibold text-muted-foreground uppercase">
          Personal finance
        </p>
        <nav aria-label="Primary" className="grid gap-2">
          {sectionIds.map((id) => (
            <div key={id}>{sectionLink(id, sections[id], sidebarLink)}</div>
          ))}
        </nav>
      </aside>
      <nav
        aria-label="Primary"
        data-slot="workspace-mobile-nav"
        className="row-start-3 hidden items-center justify-between gap-1 text-xs font-medium text-muted-foreground max-md:flex"
      >
        {mobileLinks.map(([id, label]) => (
          <div key={id}>{sectionLink(id, label, mobileLink)}</div>
        ))}
        <Popover open={moreOpen} onOpenChange={setMoreOpen}>
          <PopoverTrigger asChild>
            <Button
              variant="ghost"
              data-active={moreSections.some((id) => id === section)}
              className="min-h-11 min-w-11 justify-end data-[active=true]:font-semibold data-[active=true]:text-primary"
            >
              More
            </Button>
          </PopoverTrigger>
          <PopoverContent
            side="top"
            align="end"
            className="grid w-56 gap-2 p-2"
          >
            {moreSections.map((id) => (
              <div key={id}>{sectionLink(id, sections[id], sidebarLink)}</div>
            ))}
          </PopoverContent>
        </Popover>
      </nav>
    </>
  );
}
