import Link from "next/link";
import { cn } from "@/lib/utils";

/** The paisa360 wordmark, linking home. */
export function Brand({ className }: { className?: string }) {
  return (
    <Link
      href="/overview"
      className={cn(
        "justify-self-start text-[26px] leading-[normal] font-bold text-primary",
        className,
      )}
    >
      paisa360
    </Link>
  );
}
