"use server";

import type { Session } from "@/content/activity";
import { upcomingSessions } from "@/lib/sessions";
import { getMemberOnlySessions } from "./sessions";

/**
 * Sesi mendatang berlabel "Member" untuk member yang login — dipanggil dari browser supaya halaman
 * Activity tetap statis (ISR) untuk semua orang. Tanpa login → [].
 */
export async function upcomingMemberSessions(): Promise<Session[]> {
  return upcomingSessions(await getMemberOnlySessions(), new Date());
}
