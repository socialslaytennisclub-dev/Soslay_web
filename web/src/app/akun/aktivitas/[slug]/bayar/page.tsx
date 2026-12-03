import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { BookingPayView } from "@/components/member/BookingPay/BookingPayView";
import { getMyMember } from "@/server/member/profile";
import { getMyWebBooking } from "@/server/member/web-booking";
import { getShopBank } from "@/server/shop/settings";

export const metadata: Metadata = { title: "Pembayaran booking — SOSLAY" };

/** Bayar booking activity di website: transfer ke rekening Soslay (sama dengan Shop) + upload bukti. */
export default async function BookingPayPage({ params }: PageProps<"/akun/aktivitas/[slug]/bayar">) {
  const { slug } = await params;
  const [booking, me, bank] = await Promise.all([getMyWebBooking(slug), getMyMember(), getShopBank()]);
  if (!booking) notFound();
  return <BookingPayView booking={booking} bank={bank} memberName={me?.profile.fullName ?? ""} />;
}
