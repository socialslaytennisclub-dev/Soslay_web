import { CalendarDays, Clock, MapPin, Trophy, Users, Wallet } from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import type { ReactNode } from "react";
import { Container } from "@/components/ui";
import { activityTypeLabel, levelLabel, sessionStart, sessionTimeZone } from "@/content/activity";
import { ACTIVITY_PATHS } from "@/content/activity-paths";
import { cx } from "@/lib/cx";
import { CITY_TZ_LABEL, formatJamRange, formatTanggal } from "@/lib/format";
import { blurProps } from "@/lib/image";
import { initials } from "@/lib/text";
import type { WebBookingStage } from "@/server/member/web-booking";
import type { WebsiteSessionDetail } from "@/server/public/session-detail";
import { JoinBar } from "./JoinBar";
import styles from "./ActivityDetail.module.css";

const rupiah = new Intl.NumberFormat("id-ID");
const FACE = [styles.face0, styles.face1, styles.face2, styles.face3];

function slotsText(left: number | undefined, capacity: number | undefined) {
  if (left === undefined) return capacity ? `${capacity} players` : null;
  if (left <= 0) return "Fully booked";
  return `${left} slot${left === 1 ? "" : "s"} remaining${capacity ? ` of ${capacity}` : ""}`;
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** Kalimat di kartu Participants: nama depan (maks. 3) + sisanya; null = jumlah tidak diketahui. */
function participantsText(named: string[], total: number | undefined): string | null {
  if (total === undefined) return null;
  if (!total) return "No one has joined yet — be the first to grab a slot.";
  const rest = total - named.length;
  const who = named.length ? `Play with ${named.join(", ")}${rest > 0 ? ` and ${plural(rest, "other")}` : ""}` : `${plural(total, "player")} joined`;
  return `${who}. Partners are announced at check-in.`;
}

/** Deskripsi dari admin / Kuyy: teks biasa, link http(s) dibuat bisa diklik. */
function linkify(text: string): ReactNode[] {
  return text.split(/(https?:\/\/[^\s]+)/g).flatMap((part, i) => {
    if (i % 2 === 0) return [part];
    // Tanda baca penutup kalimat bukan bagian link: "(lihat https://x.com/a)." → href https://x.com/a
    const [, url, tail] = /^(.*?)([.,;:!?)\]]*)$/.exec(part) ?? [part, part, ""];
    return [
      <a key={i} href={url} target="_blank" rel="noopener noreferrer nofollow" className={styles.link}>
        {url}
      </a>,
      tail,
    ];
  });
}

/**
 * Halaman detail activity: foto, judul, lalu kartu Activity details · Participants · Description (desain kartu
 * halaman sesi member), bar bawah "Join activity" (booking di website) atau "Book on Kuyy" (toggle "Booking via Kuyy").
 */
export function ActivityDetail({ session, booking, now }: { session: WebsiteSessionDetail; booking: { stage: WebBookingStage; viaWeb: boolean } | null; now: number }) {
  const start = sessionStart(session);
  const viaKuy = session.bookViaKuy !== false;
  const typePath = ACTIVITY_PATHS[session.type];
  const slots = slotsText(session.slotsLeft, session.capacity);
  const low = session.slotsLeft !== undefined && session.slotsLeft <= 3;
  const facts: { icon: ReactNode; label: string; value: ReactNode }[] = [
    { icon: <CalendarDays size={18} />, label: "Date", value: formatTanggal(start, sessionTimeZone(session)) },
    { icon: <Clock size={18} />, label: "Time", value: `${formatJamRange(session.start, session.end, " – ")} ${CITY_TZ_LABEL[session.venue.city]}` },
    {
      icon: <MapPin size={18} />,
      label: "Location",
      value: (
        <>
          {session.venue.name}
          {session.venue.address && <span className={styles.sub}>{session.venue.address}</span>}
          <a className={styles.link} href={session.mapsUrl} target="_blank" rel="noopener noreferrer">
            See map
          </a>
        </>
      ),
    },
    {
      icon: <Wallet size={18} />,
      label: "Price",
      value: (
        <>
          {/* Via Kuyy tanpa harga di admin (0) belum tentu gratis — harga ada di Kuyy. */}
          {session.price ? `Rp${rupiah.format(session.price)}` : viaKuy ? "See price on Kuyy" : "Free"}
          {!!session.price && <span className={styles.sub}>per person · {viaKuy ? "pay on Kuyy" : "pay by bank transfer"}</span>}
        </>
      ),
    },
    ...(slots ? [{ icon: <Users size={18} />, label: "Slots", value: <span className={low ? styles.alert : undefined}>{slots}</span> }] : []),
    { icon: <Trophy size={18} />, label: "Level", value: levelLabel(session.levels) },
  ];

  // Jumlah terisi satu sumber dengan baris "Slots" (sisa kuota); nama hanya untuk tampilan. Tanpa sisa kuota
  // (sesi sudah mulai) → jumlah nama; tidak ada keduanya → tidak diketahui (teks disembunyikan).
  const people = session.people ?? [];
  const filled =
    session.capacity !== undefined && session.slotsLeft !== undefined ? Math.max(session.capacity - session.slotsLeft, people.length) : people.length || undefined;
  const faces = people.slice(0, 7);
  const moreFaces = (filled ?? 0) - faces.length;
  const sentence = participantsText(people.slice(0, 3), filled);
  // Via Kuyy: nama peserta tidak dibuka publik & data Kuyy bisa belum tersinkron → kartu hanya bila sudah ada yang join.
  const showPeople = !viaKuy || (filled ?? 0) > 0;

  return (
    // Pembungkus = batas bar Join: menempel di bawah layar sampai akhir konten, tidak menimpa footer.
    <div>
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

            <section className={styles.card} aria-labelledby="activity-details">
              <h2 id="activity-details" className={styles.cardTitle}>
                Activity details
              </h2>
              <dl className={styles.facts}>
                {facts.map((f) => (
                  <div key={f.label} className={styles.fact}>
                    <span className={styles.factIcon} aria-hidden>
                      {f.icon}
                    </span>
                    <span>
                      <dt>{f.label}</dt>
                      <dd>{f.value}</dd>
                    </span>
                  </div>
                ))}
              </dl>
            </section>

            {showPeople && (
              <section className={styles.card} aria-labelledby="activity-people">
                <header className={styles.cardHead}>
                  <h2 id="activity-people" className={styles.cardTitle}>
                    Participants
                  </h2>
                  {filled !== undefined && session.capacity !== undefined && (
                    <span className={styles.pill}>
                      {filled}/{session.capacity} slots filled
                    </span>
                  )}
                </header>
                {faces.length > 0 && (
                  <ul className={styles.faces} aria-label="Participants">
                    {faces.map((name, i) => (
                      <li key={`${name}-${i}`} className={cx(styles.face, FACE[i % 4])} title={name}>
                        {initials(name)}
                      </li>
                    ))}
                    {moreFaces > 0 && <li className={cx(styles.face, styles.faceMore)}>+{moreFaces}</li>}
                  </ul>
                )}
                {sentence && <p className={styles.muted}>{sentence}</p>}
              </section>
            )}

            {session.description && (
              <section className={styles.card} aria-labelledby="activity-description">
                <h2 id="activity-description" className={styles.cardTitle}>
                  Description
                </h2>
                <p className={styles.description}>{linkify(session.description)}</p>
              </section>
            )}
          </div>
        </div>
      </Container>
      <JoinBar slug={session.slug} kuyUrl={viaKuy ? session.bookingUrl : undefined} price={viaKuy && !session.price ? undefined : (session.price ?? 0)} slotsLeft={session.slotsLeft} started={start.getTime() <= now} booking={booking} />
    </div>
  );
}
