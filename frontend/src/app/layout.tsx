import type { Metadata } from "next";
import "./globals.scss";
import "@carbon/charts-react/styles.css";
import { Providers } from "@/components/Providers";

export const metadata: Metadata = {
  title: "Branch Revenue · Head Office",
  description: "Centralised Branch Revenue Management System",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
