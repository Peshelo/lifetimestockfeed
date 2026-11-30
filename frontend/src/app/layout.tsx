import type { Metadata } from "next";
import "./globals.scss";
import "@carbon/charts-react/styles.css";
import { Providers } from "@/components/Providers";

export const metadata: Metadata = {
  title: "Lifetime Stock Feeds · Branch Revenue Management",
  description: "Sales, quotations, stock and revenue from every branch, consolidated at Head Office as they happen.",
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
