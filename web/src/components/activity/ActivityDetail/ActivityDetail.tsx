import { CalendarDays, MapPin, Users, Wallet, BarChart3 } from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import { Container } from "@/components/ui";
import { activityTypeLabel, levelLabel, sessionStart, sessionTimeZone } from "@/content/activity";
import { ACTIVITY_PATHS } from "@/content/activity-paths";
import { formatJamRange, formatTanggal } from "@/lib/format";
import { blurProps } from "@/lib/image";
import type { WebBookingStage } from "@/server/member/web-booking";
import type { WebsiteSessionDetail } from "@/server/public/session-detail";
import { JoinBar } from "./JoinBar";
import styles from "./ActivityDetail.module.css";

const rupiah = new Intl.NumberFormat("id-ID");

function slotsText(left: number | undefined, capacity: number | undefined) {
  if (left === undefined) return capacity ? `${capacity} players` : null;
  if (left <= 0) return "Fully booked";
  return `${left} slot${left === 1 ? "" : "s"} remaining${capacity ? ` of ${capacity}` : ""}`;
}

/**
 * Halaman activity yang dibooking langsung di website (toggle admin "Booking via Kuyy" mati):
 * foto, judul, jadwal, venue + peta, harga, sisa slot, level, deskripsi, lalu bar "Join".
 */
export function ActivityDetail({ session, booking, now }: { session: WebsiteSessionDetail; booking: { stage: WebBookingStage; viaWeb: boolean } | null; now: number }) {
  const start = sessionStart(session);
  const typePath = ACTIVITY_PATHS[session.type];
  const slots = slotsText(session.slotsLeft, session.capacity);
  return (
    <>
      <Container className={styles.page}>
        <nav className={styles.crumbs} aria-label="Breadcrumb">
          <Link href="/activity">Activity</Link> / <Link href={`/activity/${typePath}`}>{activityTypeLabel(session.type)}</Link>
        </nav>
        <div className={styles.layout}>
          <div className={styles.photo}>
            <Image src={session.image} {...blurProps(session.image)} alt={`${session.title} at ${session.venue.name}`} fill preload sizes="(min-width: 1024px) 560px, 100vw" style={{ objectPosition: session.imagePosition }} />
            <span className={styles.badge}>{activityTypeLabel(session.type)}</span>
          </div>

          <div className={styles.info}>
            <h1 className={styles.title}>{session.title}</h1>
            <ul className={styles.facts}>
              <li>
                <CalendarDays size={22} aria-hidden />
                <span>
                  <strong>{formatTanggal(start, sessionTimeZone(session))}</strong>
                  <span className={styles.sub}>{formatJamRange(session.start, session.end)}</span>
                </span>
              </li>
              <li>
                <MapPin size={22} aria-hidden />
                <span>
                  <strong>{session.venue.name}</strong>
                  {session.venue.address && <span className={styles.sub}>{session.venue.address}</span>}
                  <a className={styles.link} href={session.mapsUrl} target="_blank" rel="noopener noreferrer">
                    See map
                  </a>
                </span>
              </li>
              <li>
                <Wallet size={22} aria-hidden />
                <span>
                  <strong>{session.price ? `Rp${rupiah.format(session.price)}` : "Free"}</strong>
                  <span className={styles.sub}>per person · pay by bank transfer</span>
                </span>
              </li>
              {slots && (
                <li>
                  <Users size={22} aria-hidden />
                  <span>
                    <strong className={session.slotsLeft !== undefined && session.slotsLeft <= 3 ? styles.alert : undefined}>{slots}</strong>
                  </span>
                </li>
              )}
              <li>
                <BarChart3 size={22} aria-hidden />
                <span>
                  <strong>{levelLabel(session.levels)}</strong>
                  <span className={styles.sub}>Recommended level</span>
                </span>
              </li>
            </ul>
          </div>
        </div>

        {session.description && (
          <section className={styles.description} aria-labelledby="activity-description">
            <h2 id="activity-description">Description</h2>
            <p>{session.description}</p>
          </section>
        )}
      </Container>
      <JoinBar slug={session.slug} price={session.price ?? 0} slotsLeft={session.slotsLeft} started={start.getTime() <= now} booking={booking} />
    </>
  );
}
