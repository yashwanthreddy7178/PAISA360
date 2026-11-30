import type { ReactNode } from "react";
import "./globals.css";
import "../components/ui/primitives.css";
import { QueryProvider } from "./query-provider";

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        <QueryProvider>{children}</QueryProvider>
      </body>
    </html>
  );
}
