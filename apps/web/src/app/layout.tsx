import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "IPO Split Matching",
  description: "Group IPO split matching and payment planning",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
