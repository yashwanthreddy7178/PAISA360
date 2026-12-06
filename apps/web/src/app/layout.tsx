import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import "./globals.css";
import "../components/ui/primitives.css";
import { QueryProvider } from "./query-provider";

export const metadata: Metadata = {
  title: "Paisa360",
  description: "Personal finance across the United States and India.",
};

export const viewport: Viewport = {
  themeColor: "#126b57",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        <QueryProvider>{children}</QueryProvider>
      </body>
    </html>
  );
}
