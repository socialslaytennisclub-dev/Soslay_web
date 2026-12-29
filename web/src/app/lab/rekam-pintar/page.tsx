import type { Metadata, Viewport } from "next";
import { notFound } from "next/navigation";
import { RekamPintar } from "@/components/lab/RekamPintar/RekamPintar";

export const metadata: Metadata = {
  title: "Rekam Pintar (lab) — SOSLAY",
  robots: { index: false, follow: false },
};

export const viewport: Viewport = { viewportFit: "cover" };

/**
 * Prototipe, tidak ada di menu. Hanya terbuka di `next dev` dan link preview Vercel; di tempat lain
 * (termasuk production) 404. LAB=1 untuk mencoba hasil `next start` di laptop.
 */
const labOpen = process.env.VERCEL_ENV === "preview" || (!process.env.VERCEL_ENV && (process.env.NODE_ENV === "development" || process.env.LAB === "1"));

export default function RekamPintarPage() {
  if (!labOpen) notFound();
  return <RekamPintar />;
}
