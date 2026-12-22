import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "IPO Split Matching",
  description: "Group IPO split matching and payment planning",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script
          // Apply the saved (or system) theme before first paint so there is no light flash in dark mode.
          dangerouslySetInnerHTML={{
            __html: "try{var t=localStorage.getItem('theme');if(t!=='light'&&t!=='dark'){t=matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light'}document.documentElement.dataset.theme=t}catch(e){}",
          }}
        />
      </head>
      <body>{children}</body>
    </html>
  );
}
