import type { Metadata } from "next";
import { Pacifico, Source_Sans_3 } from "next/font/google";
import "./globals.css";
import { AuthProvider } from "@/components/auth-provider";
import { AccountGate } from "@/components/accounts/account-provider";

const sans = Source_Sans_3({ subsets: ["latin"], variable: "--font-sans", display: "swap" });
const script = Pacifico({ subsets: ["latin"], weight: "400", variable: "--font-script", display: "swap" });

export const metadata: Metadata = {
  title: "Tunity — Your practice, in tune",
  description: "Your recordings, practice projects, and musical feedback.",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en" className={`${sans.variable} ${script.variable}`}>
      <body>
        <AuthProvider><AccountGate>{children}</AccountGate></AuthProvider>
      </body>
    </html>
  );
}
