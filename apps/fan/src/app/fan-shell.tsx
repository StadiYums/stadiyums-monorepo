"use client";
import type { ReactNode } from "react";
import { usePathname } from "next/navigation";
import { AppShell,ThemeProvider,VendorToggle } from "@stadiyums/ui";
import { FanProvider } from "../providers/FanProvider";

export function FanShell({children}:{children:ReactNode}) {
  const path=usePathname();
  if (path==="/express") return children;
  return <ThemeProvider><FanProvider><AppShell width="mobile">{children}</AppShell></FanProvider><VendorToggle/></ThemeProvider>;
}
