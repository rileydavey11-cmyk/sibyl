import "./globals.css";
import "./indigo.css";
import { AppShell } from "../components/AppFrame";
import { GatewayProvider } from "../lib/gateway";

export const metadata = {
  title: "Zenith",
  applicationName: "Zenith",
  appleWebApp: { capable: true, title: "Zenith" },
  description: "Talk naturally. Zenith listens, thinks, and shows you."
};

export const viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#FFFFFF" },
    { media: "(prefers-color-scheme: dark)", color: "#10111B" }
  ]
};

// Apply the saved theme before first paint to avoid a flash. Also turn off
// @openuidev/react-lang's development auto-mount of the third-party OpenUI
// devtools overlay in addition to the webpack alias.
const themeScript = `globalThis[Symbol.for("openui.devtools.autoMount")]=true;try{var t=localStorage.getItem("sibyl.theme");if(t==="light"||t==="dark")document.documentElement.dataset.theme=t;else document.documentElement.dataset.theme=matchMedia("(prefers-color-scheme: dark)").matches?"dark":"light"}catch(e){}`;

export default function RootLayout({
  children
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
      </head>
      <body>
        {/* One gateway connection for every screen; the frame (rail + content) around them. */}
        <GatewayProvider>
          <AppShell>{children}</AppShell>
        </GatewayProvider>
      </body>
    </html>
  );
}
