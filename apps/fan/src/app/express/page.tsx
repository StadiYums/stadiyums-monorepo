import { Suspense } from "react";
import { Express } from "./express";
export const metadata = {title:"StadiYums Express",robots:{index:false,follow:false},referrer:"no-referrer"};

export default function ExpressPage() {
  return <main className="mx-auto min-h-screen max-w-2xl space-y-6 p-5 sm:p-8">
    <header><p className="text-sm font-semibold uppercase tracking-wider">StadiYums Express</p>
    <h1 className="text-3xl font-bold">Food delivered to your seat</h1></header>
    <Suspense fallback={<p>Loading Express…</p>}><Express/></Suspense>
  </main>;
}
