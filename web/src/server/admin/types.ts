import type { OrderStage, ShippingMethod } from "@/lib/checkout";
import type { MyOrder } from "@/server/shop/types";
import type { KudosTop, MemberKudos } from "@/lib/kudos";
import type { CrewRole } from "@/lib/crew";
import type { VenueSport } from "@/lib/venue-options";
/**
 * Tipe data admin — cermin dari tabel/view di supabase/migrations (profiles, member_stats,
 * sessions + session_fill, bookings, orders, …). UI admin hanya bergantung pada tipe ini,
 * jadi sumber datanya (demo ↔ Supabase) bisa diganti tanpa menyentuh komponen.
 */

export type Tier = "basic" | "silver" | "gold" | "platinum";
export type MemberStatus = "active" | "inactive" | "suspended";
export type TennisLevel = "beginner" | "beginner_intermediate" | "intermediate" | "intermediate_advanced" | "advanced";
export type BookingStatus = "registered" | "waitlisted" | "cancelled" | "attended" | "no_show";
export type PaymentStatus = "pending" | "paid" | "failed" | "refunded";
export type OrderStatus = "pending" | "processing" | "shipped" | "completed" | "cancelled";

/** Baris tabel Members (profiles ⨝ member_stats). */
export type MemberListItem = {
  id: string;
  memberCode: string;
  fullName: string;
  email: string;
  kuyId: string;
  instagram: string;
  city: string;
  level: TennisLevel;
  tier: Tier;
  status: MemberStatus;
  joinedAt: string; // ISO
  sessionsAttended: number;
  pointsBalance: number;
  lastPlayedAt: string | null;
  /** Untuk filter "Minat" & segmen. */
  lookingFor: string[];
  eventTypes: string[];
  playFrequency: string;
};

export type MemberTimelineItem = {
  kind: "booking" | "attended" | "purchase" | "tier" | "no_show" | "profile" | "points";
  title: string;
  detail: string;
  at: string;
  badge: { label: string; tone: "lime" | "indigo" | "neutral" | "pink" };
};

/** Isi tab Aktivitas detail member (getMemberActivity). */
export type MemberActivity = { view: "all" | "points"; items: MemberTimelineItem[]; failed: boolean };

export type MemberBookingRow = {
  sessionTitle: string;
  venueName: string;
  startsAt: string;
  payment: PaymentStatus;
  status: BookingStatus;
};

export type MemberNote = { id: string; author: string; body: string; at: string };

/** Satu pengeluaran member: tiket activity, pembayaran trip, atau order shop yang lunas. */
export type MemberSpendItem = { kind: "activity" | "trip" | "shop"; title: string; detail: string; at: string; amount: number };

/** Total uang yang sudah dibayar member, dipisah per jenis. */
export type MemberSpend = {
  total: number;
  activities: { amount: number; count: number };
  trips: { amount: number; count: number };
  shop: { amount: number; count: number };
  /** Terbaru dulu. */
  items: MemberSpendItem[];
  /** Sebagian query gagal (error / izin) → angka bisa kurang dari seharusnya. */
  incomplete: boolean;
};

/** Satu baris kartu "Member spent terbanyak" di Overview (Rupiah, aturan = MemberSpend). */
export type TopSpender = { id: string; fullName: string; memberCode: string; total: number; activities: number; trips: number; shop: number };
export type TopSpenders = {
  members: TopSpender[];
  /** Jumlah member yang pernah membayar sesuatu. */
  spenders: number;
  /** Sebagian query gagal (error / izin) → peringkat bisa kurang lengkap. */
  incomplete: boolean;
};

/** Review yang pernah diberikan member di satu activity (tab Review detail member). */
export type MemberReview = {
  sessionId: string;
  sessionTitle: string;
  venueName: string;
  startsAt: string | null;
  rating: number;
  host: number | null;
  venue: number | null;
  format: number | null;
  highlights: string[];
  comment: string | null;
  testimonial: boolean;
  at: string;
};

/** Review member untuk tab Review: maks. sekian terbaru dari `total`; failed = gagal dimuat. */
export type MemberReviewList = { items: MemberReview[]; total: number; failed: boolean };

/** Kudos member: yang diterima (agregat anonim) & jumlah yang ia berikan — null = gagal dimuat. */
export type MemberKudosSummary = { received: MemberKudos | null; given: number | null };

export type MemberDetail = MemberListItem & {
  phone: string;
  birthDate: string | null;
  gender: "male" | "female" | "undisclosed";
  reclubId: string | null;
  playFormat: string;
  hand: string;
  playingSince: string;
  hoursPlayed: number;
  attendanceRate: number;
  spend: MemberSpend;
  pointsEarned: number;
  bookings: MemberBookingRow[];
  notes: MemberNote[];
};

export type MembersQuery = {
  /** today = daftar hari ini (WIB); new = 30 hari terakhir. */
  tab?: "all" | "active" | "new" | "today" | "inactive";
  q?: string;
  tier?: Tier;
  level?: TennisLevel;
  city?: string;
  frequency?: string;
  interest?: string;
  sort?: "name" | "points" | "last_played" | "joined";
  dir?: "asc" | "desc";
  page?: number;
};

export type MembersResult = {
  items: MemberListItem[];
  total: number;
  page: number;
  pageSize: number;
  pageCount: number;
  counts: { all: number; active: number; new: number; today: number; inactive: number };
  cities: string[];
};

export type Segment = { id: string; name: string; count: number; query: MembersQuery; /** Disimpan tim (bisa dihapus). */ custom?: boolean };

export type UpcomingSession = {
  id: string;
  title: string;
  venueName: string;
  startsAt: string;
  capacity: number;
  booked: number;
  /** Penuh / Hampir penuh / Buka — aturan sama dengan daftar Activities. */
  status: SessionDisplayStatus;
};

export type OrderRow = {
  code: string;
  customer: string;
  items: string;
  total: number;
  payment: PaymentStatus;
  status: OrderStatus;
  placedAt: string;
};

export type OverviewData = {
  generatedAt: string;
  kpis: {
    activeMembers: number;
    activeMembersDelta: number; // persen vs bulan lalu
    newMembersThisMonth: number;
    bookingsThisWeek: number;
    bookingsDelta: number;
    capacityFilled: number; // persen
    salesThisMonth: number;
    salesDelta: number;
    ordersThisMonth: number;
    attendanceRate: number;
    attendanceDelta: number;
    noShowsThisWeek: number;
  };
  weeklyBookings: { weekStart: string; count: number }[];
  upcomingSessions: UpcomingSession[];
  upcomingCount: number;
  newestMembers: MemberListItem[];
  tierDistribution: { tier: Tier; count: number }[];
  levelDistribution: { level: TennisLevel; count: number }[];
  recentOrders: OrderRow[];
  ordersToProcess: number;
  topProducts: { name: string; image: string; sold: number; revenue: number }[];
};

// ── Activities (sessions ⨝ venues ⨝ session_fill) ───────────────────────────
export type SessionStatus = "draft" | "published" | "cancelled" | "completed";
/** Status tampilan di tabel Activities (diturunkan dari status + isi + publish_at). */
export type SessionDisplayStatus = "draft" | "scheduled" | "published" | "almost_full" | "full" | "completed" | "cancelled";

export type SessionRow = {
  id: string;
  title: string;
  typeSlug: string;
  typeLabel: string;
  image: string;
  startsAt: string;
  endsAt: string;
  venueName: string;
  venueCity: string;
  venueType: string;
  capacity: number;
  booked: number;
  waitlisted: number;
  price: number;
  status: SessionStatus;
  displayStatus: SessionDisplayStatus;
};

export type SessionsQuery = {
  tab?: "upcoming" | "completed" | "draft" | "archived";
  q?: string;
  type?: string;
  venue?: string;
  /** Rentang tanggal: "7" / "30" / "90" hari dari hari ini, atau "all". Default tab Mendatang = 30. */
  range?: "7" | "30" | "90" | "all";
  /** Urutan: jadwal sesi, judul, atau waktu dibuat. Kosong = default per tab. */
  sort?: SessionSort;
  dir?: "asc" | "desc";
};

export type SessionSort = "schedule" | "title" | "created";

/** Baris daftar Activities: sesi biasa, atau trip (baris induk + activity per lapangan). */
export type ActivityListRow = { kind: "session"; session: SessionRow } | { kind: "trip"; item: { trip: TripDetail; summary: TripSummary; display: TripStatus } };

export type SessionsResult = {
  rows: ActivityListRow[];
  counts: { upcoming: number; completed: number; draft: number; archived: number };
  venues: string[];
  types: { slug: string; label: string }[];
  range: { from: string; to: string } | null;
  /** Urutan yang benar-benar dipakai (default per tab kalau query kosong). */
  sort: SessionSort;
  dir: "asc" | "desc";
};

export type SessionParticipant = {
  /** session_participants.id (import Kuyy); mode demo = id member. */
  id: string;
  /** Member Soslay yang cocok — null untuk tamu tanpa akun. */
  memberId: string | null;
  name: string;
  /** Username yang ditampilkan: member → username Soslay (Kuy ID di profilnya, bisa beda dengan
   *  username di file Kuyy); belum member → username Kuyy dari file (tidak ditampilkan di UI). */
  kuyId: string;
  /** ID Soslay (nomor member, mis. "SOS 0541 2610") — ID utama member; kosong untuk ghost. */
  memberCode: string;
  /** Belum member → ghost member; jumlah aktivitas Soslay yang sudah dia ikuti (termasuk sesi ini). */
  ghostActivities: number | null;
  /** Nomor WhatsApp tanpa +62/0 (dari Kuyy / profil) — untuk undangan daftar member. */
  phone: string;
  level: TennisLevel | null;
  /** Level gabungan dari penilaian host (NTRP, rata-rata) — untuk acak line-up (Americano & Rotating Partner); null = belum dinilai. */
  ratedNtrp?: number | null;
  payment: PaymentStatus;
  /**
   * Baris file Kuyy & tambahan admin: nominal tiket & jalur bayarnya (Kuy → Saldo Kuyy, Manual → akun bayar
   * manual, mis. BCA). Bisa diubah admin bersama status bayar; masuk Keuangan setelah activity selesai & lunas.
   * null = pembayarannya tidak diubah di sini (booking website, peserta paket trip).
   */
  editablePayment: { amount: number; via: "kuy" | "manual" } | null;
  /** Nomor registrasi di daftar peserta ("U3", "ADM-…"); null = booking tanpa baris peserta. */
  regNo: string | null;
  /** Baris dari file Kuyy (lib/kuy-participant), termasuk impor lama tanpa username. */
  kuyImport: boolean;
  /** Impor Kuyy lama yang username Kuyy-nya kosong: belum dihitung Keuangan, username wajib diisi saat pembayarannya diubah. */
  needsKuyUsername: boolean;
  /** Tanggal bayar impor Kuyy (YYYY-MM-DD, WIB); "" = tidak tercatat. */
  paidOn: string;
  status: BookingStatus;
  source: "website" | "kuy" | "admin" | "trip";
  checkedIn: boolean;
  guests: number;
  /** Kudos teratas member ini (semua sesi, BR-23) — chip di daftar peserta untuk menyusun line-up. */
  kudosTop?: KudosTop | null;
};

export type SessionDetail = SessionRow & {
  /** Activity trip (Tennis Escape): host & fotografer member diatur di editor trip. Tidak ada = sesi biasa. */
  tripId?: string;
  description: string;
  /** Foto cover yang diupload (URL Storage) — null = pakai foto venue. */
  coverPath: string | null;
  court: string;
  courts: string[];
  pointsPerAttendance: number;
  visibility: "public" | "members" | "link";
  publishAt: string | null;
  /** Batas tampil di website (ISO) — null = sampai sesi mulai. */
  visibleUntil: string | null;
  waitlistEnabled: boolean;
  membersOnly: boolean;
  /** true = tombol Booking website ke Kuyy (link Kuy / halaman Social Slay); false = booking langsung di website. */
  bookViaKuy: boolean;
  /** Tombol "Preview": halaman detail activity bila sesi (tersimpan) sedang tayang di website, selain itu daftar /activity. */
  previewHref: string;
  /** Booking langsung di website: status transfer & bukti menunggu verifikasi (kartu "Pembayaran booking website"). */
  webPayments: import("./web-payments").WebPaymentRow[];
  /** Booking website belum lunas (data live) — kartu pembayaran tetap tampil walau toggle "Booking via Kuyy" nyala lagi. */
  webPaymentsOpen: number;
  showOnHomepage: boolean;
  recommendedLevels: TennisLevel[];
  repeatWeekly: boolean;
  kuyUrl: string;
  crew: { name: string; role: "Host" | "Coach" | "Fotografer" }[];
  participants: SessionParticipant[];
  paid: number;
  checkedIn: number;
  play: SessionPlay;
  /** Member yang ditunjuk host khusus sesi ini (hak berakhir saat sesi diakhiri). */
  hosts: SessionHost[];
  matches: SessionMatch[];
  photos: SessionPhotos;
  /** Review dari peserta & host sesi (tab Review member), terbaru di atas. */
  reviews: SessionReview[];
  /** Kudos activity ini (BR-23) termasuk yang dihapus, terbaru di atas — admin melihat pemberi. */
  kudos: SessionKudosEntry[];
};

/** Satu kudos untuk admin (moderasi). giver null = akun pemberi sudah dihapus. */
export type SessionKudosEntry = {
  id: string;
  giver: { id: string; name: string } | null;
  receiver: { id: string; name: string };
  receiverRole: "participant" | "host";
  category: string;
  at: string;
  deleted: { at: string; reason: string | null; source: "giver" | "admin" | "system" } | null;
};

/** Satu review sesi untuk admin. Rating 1–5; null = tidak diisi. */
export type SessionReview = {
  memberId: string;
  name: string;
  /** Yang memberi review adalah host sesi ini. */
  isHost: boolean;
  rating: number;
  host: number | null;
  venue: number | null;
  format: number | null;
  highlights: string[];
  comment: string | null;
  /** Member mengizinkan review dipakai sebagai testimoni. */
  testimonial: boolean;
  at: string;
};

/** rotating = Rotating Partner (partner berganti tiap ronde, tim diseimbangkan per level). */
export type MatchFormat = "none" | "americano" | "rotating" | "round_robin" | "knockout";

export type SessionPlay = {
  matchFormat: MatchFormat;
  courtCount: number;
  roundCount: number;
  targetPoints: number;
  scoreEntry: "host" | "participants";
  /** Peringkat dari total poin atau jumlah menang. */
  leaderboardMode: "points" | "wins";
  showLeaderboard: boolean;
  /** Slay Point juara 1 / 2 / 3 untuk activity ini (0 = tanpa bonus), dibagikan saat sesi ditutup.
   *  null = activity lama dengan aturan lama 100 / 75 / 50. */
  podiumBonus: [number, number, number] | null;
  liveStartedAt: string | null;
  endedAt: string | null;
  /** Ronde terjauh yang sudah dimulai (current_round / started_rounds, atau ronde live otomatis di jam jadwal); 0 = belum ada. */
  startedThrough: number;
};

/** Member yang jadi crew sesi: host (akses Panel Host) atau fotografer. */
export type SessionHost = { memberId: string; name: string; code: string; role: CrewRole };

/** Foto sesi: album Google Drive + 1 thumbnail, tampil di halaman Sesi Selesai member. */
export type SessionPhotos = { albumUrl: string; coverPath: string | null; count: number | null; postedAt: string | null };

/** Pemain = SessionParticipant.id. Skor null = belum dimainkan. */
export type SessionMatch = {
  /** session_matches.id — kosong untuk line-up yang belum disimpan. */
  id?: string;
  round: number;
  court: number;
  a: [string, string];
  b: [string, string];
  scoreA: number | null;
  scoreB: number | null;
};

/** Hasil baca XLSX Kuyy + kecocokan dengan member Soslay (preview sebelum impor). */
export type KuyImportPreviewRow = {
  regNo: string;
  name: string;
  email: string;
  phone: string;
  instagram: string;
  level: TennisLevel | null;
  levelRaw: string;
  username: string;
  amount: number;
  paymentMethod: string;
  ticket: string;
  ticketPrice: number;
  skipReason: string | null;
  member: { id: string; name: string; code: string; username: string; by: "email" | "telepon" | "Kuy ID" } | null;
  /** Sudah ada di sesi ini (import sebelumnya) → akan diperbarui. */
  existing: boolean;
  /** Belum jadi member: "whatsapp" = bisa diundang daftar lewat link wa.me; "none" = tanpa nomor, tetap tamu. */
  invite: "whatsapp" | "none" | null;
  /** Belum member tapi sudah tercatat sebagai ghost dari aktivitas sebelumnya (jumlah aktivitasnya). */
  ghost: { activities: number } | null;
  /** Peringatan sebelum disimpan (username kosong, mungkin dobel) — admin tetap boleh lanjut. */
  warnings: string[];
};

export type KuyImportPreview = { fileName: string; fileSize: number; eventTitle: string; rows: KuyImportPreviewRow[] };

// ── Orders ──────────────────────────────────────────────────────────────────

/** Tab Orders (aturan Shop §1): Semua · Verifikasi · Perlu dikirim · Dikirim · Selesai (+ Menunggu bayar & Dibatalkan). */
export type OrdersTab = "all" | "verify" | "to_process" | "shipped" | "completed" | "awaiting" | "cancelled";

export type OrdersQuery = { tab?: OrdersTab; q?: string; payment?: PaymentStatus; month?: string; order?: string };

export type OrderListItem = {
  code: string;
  memberId: string;
  customer: string;
  image: string;
  summary: string;
  total: number;
  payment: PaymentStatus;
  status: OrderStatus;
  placedAt: string;
  /** Status gabungan (Menunggu bayar / verifikasi / upload ulang / dikemas / …). */
  stage: OrderStage;
  method: ShippingMethod | null;
  /** Bukti yang menunggu verifikasi diunggah pada… (chip "Lewat 12 jam"). */
  proofAt: string | null;
  /** Bukti menunggu verifikasi lebih dari 12 jam (SLA, chip "Lewat 12 jam"). */
  proofLate: boolean;
};

/** Data transfer order lama yang dicatat admin (tanpa file bukti) — menunggu verifikasi. */
export type ManualProof = { amount: number; senderBank: string; transferDate: string; uploadedAt: string };

export type OrderDetail = OrderListItem & {
  /** Detail checkout website (bukti transfer, sesi pickup, …); null untuk order lama / Kuy. */
  shop: MyOrder | null;
  /** Order lama (bukan checkout website) yang menunggu verifikasi: data transfer yang dicatat admin. */
  manualProof: ManualProof | null;
  channel: "Website" | "Kuy" | "Tukar poin" | "Input manual (order lama)";
  paymentMethod: string;
  customerTier: Tier;
  customerPhone: string;
  previousOrders: number;
  items: { name: string; variant: string; image: string; price: number; quantity: number }[];
  subtotal: number;
  shippingCost: number;
  pointsDiscount: number;
  grandTotal: number;
  address: string;
  courier: string;
  trackingNumber: string | null;
};

export type OrdersResult = {
  items: OrderListItem[];
  counts: Record<OrdersTab, number>;
  months: { value: string; label: string }[];
  kpis: {
    toVerify: number;
    verifyLate: number;
    awaiting: number;
    toShipByMethod: string;
    toProcess: number;
    overdue: number;
    inTransit: number;
    completedThisMonth: number;
    revenueThisMonth: number;
    revenueDelta: number;
    monthLabel: string;
    prevMonthLabel: string;
  };
};

// ── Konten & Galeri ─────────────────────────────────────────────────────────

export type ContentSection = {
  key: string;
  name: string;
  icon: string;
  summary: string;
  enabled: boolean;
  title: string;
  description: string;
  /** Batas karakter deskripsi di form. */
  maxLength: number;
  cta?: { label: string; href: string };
  image?: string;
  overlay?: boolean;
  /** Isi section diambil otomatis dari modul lain. */
  source?: { label: string; href: string };
  scheduleNote?: string;
  /** Draft berbeda dari versi yang tayang di website. */
  unpublished?: boolean;
};

/** Activity yang sudah berlangsung — pilihan "Activity" saat upload foto galeri, beserta pesertanya (untuk tag). */
export type GalleryActivity = {
  id: string;
  title: string;
  venueName: string;
  startsAt: string;
  participants: { id: string; name: string; instagram: string }[];
};

/** Foto galeri sesi (tabel photos): terkait 1 activity, caption, member ter-tag. */
export type AdminGalleryPhoto = {
  id: string;
  url: string;
  caption: string;
  sessionId: string | null;
  activity: { title: string; venueName: string; date: string };
  members: { id: string; name: string }[];
  createdAt: string;
};

/** Post Instagram, TikTok & Threads di feed homepage (lib/community-posts). */
export type { StoredPost as CommunityPost } from "@/lib/community-posts";

/** Testimoni komunitas (Figma 09b–09f) — teks atau video pendek 9:16. */
export type AdminTestimonial = {
  id: string;
  kind: "text" | "video";
  name: string;
  /** "@anitya07" (tanpa @ di database juga diterima). */
  handle: string;
  quote: string;
  avatar: string | null;
  memberId: string | null;
  sortOrder: number;
  visible: boolean;
  videoUrl: string | null;
  videoPlatform: "instagram" | "tiktok" | "youtube" | "upload" | null;
  durationSeconds: number | null;
  createdAt: string;
};

export type SitePage = { path: string; name: string; description: string; updatedAt: string; updatedBy: string };

// ── Settings & Roles ────────────────────────────────────────────────────────

export type AdminModule = "overview" | "members" | "activities" | "venues" | "products" | "orders" | "content" | "settings" | "finance";
export type ModuleAccess = "edit" | "view" | "none";

export type StaffMember = {
  id: string;
  name: string;
  email: string;
  role: string;
  status: "active" | "invited" | "disabled";
  lastActiveAt: string | null;
};

export type RolePermissions = { name: string; isSystem: boolean; access: Record<AdminModule, ModuleAccess> };

export type Integration = {
  key: string;
  label: string;
  description: string;
  status: "connected" | "disconnected" | "needs_reauth";
  lastSyncAt: string | null;
};

export type AuditEntry = { actor: string; action: string; at: string };

export type AppSettings = {
  clubName: string;
  contactEmail: string;
  whatsapp: string;
  timezone: string;
  monthlySessionTarget: number;
  rupiahPerPoint: number;
  annualTargets: { sessions: number; hours: number; venues: number };
  tiers: { tier: Tier; label: string; minPoints: number }[];
  paymentMethods: { key: string; label: string; enabled: boolean; fee: string }[];
  bookingPaymentDeadlineHours: number;
  notifications: { key: string; label: string; hint: string; channel: string; enabled: boolean }[];
};

// ── Venues & Products ───────────────────────────────────────────────────────

export type AdminVenue = {
  slug: string;
  name: string;
  city: string;
  sport: VenueSport;
  type: string;
  image: string;
  courts: number;
  sessionsThisMonth: number;
  /** Persen kursi terisi bulan ini; null kalau belum ada sesi. */
  occupancy: number | null;
  sessionsTotal: number;
  visible: boolean;
  note?: string;
};

export type StockState = "ok" | "low" | "out";

export type AdminProduct = {
  slug: string;
  sku: string;
  name: string;
  category: string;
  categoryLabel: string;
  image: string;
  variants: string[];
  price: number;
  compareAtPrice?: number;
  stock: number;
  stockState: StockState;
  sold: number;
  visible: boolean;
  status: "draft" | "active" | "archived";
};

/** Form edit produk (products + product_images + product_variants). */
export type ProductForm = {
  id: string | null;
  slug: string;
  sku: string;
  name: string;
  /** Baris kecil di kartu Shop, mis. "Oversized fit T-shirt". */
  subtitle: string;
  category: "apparel" | "socks" | "pin" | "figure" | "racket" | "accessory";
  /** Atribut tetap (satu nilai) yang tampil sebagai pilihan di halaman produk. Kategori T-Shirt memakai `fits`. */
  fit: string;
  /**
   * T-Shirt: Fit yang tersedia. Satu → atribut tetap (seperti `fit`); dua atau lebih → pembeli memilih Fit dan stok
   * dicatat per Fit di tiap varian (`fitStock`).
   */
  fits: string[];
  color: string;
  price: number;
  compareAtPrice: number | null;
  description: string;
  details: string[];
  material: string;
  status: "draft" | "active" | "archived";
  featured: boolean;
  sizeGuide: boolean;
  images: { path: string; alt: string; position: string }[];
  /** Foto kartu Shop (mockup lime). Kosong → foto pertama. */
  cardImage: string;
  /** Kunci pilihan varian ("size", "grip") — kosong = satu varian tanpa pilihan. */
  optionKey: string;
  /** `stock` = total baris; `fitStock` (T-Shirt dengan beberapa Fit) = stok per Fit, mis. {"Oversized Fit": 5}. */
  variants: { value: string; stock: number; fitStock?: Record<string, number> }[];
};

/** Form edit venue (tabel venues). */
export type VenueForm = {
  id: string | null;
  slug: string;
  name: string;
  /** "Jakarta" / "Bali" (wilayah website) atau kota lain di Indonesia (lib/venue-options). */
  city: string;
  area: string;
  /** Tipe olahraga (kolom venues.sport) — default "tennis". */
  sport: VenueSport;
  type: string;
  address: string;
  mapsUrl: string;
  /** Patokan lokasi, mis. "Seberang Taman Suropati". */
  landmark: string;
  /** Zona waktu IANA: Asia/Jakarta (WIB) · Asia/Makassar (WITA) · Asia/Jayapura (WIT). */
  timezone: string;
  /** Permukaan lapangan ("Hard Court", …) — kosong untuk venue lama sebelum diisi. */
  surface: string;
  facilities: string[];
  /** Warna court, mis. "Terracotta-walled" → kartu venue: "Terracotta-walled court". */
  courtColor: string;
  tagline: string;
  description: string;
  coverPath: string;
  heroPath: string;
  courts: string[];
  active: boolean;
  homepage: boolean;
};

/** Form edit member (tabel profiles) — nilai enum database apa adanya. */
export type MemberForm = {
  id: string;
  fullName: string;
  email: string;
  phone: string;
  city: string;
  birthDate: string;
  gender: "male" | "female" | "undisclosed" | "";
  kuyId: string;
  instagram: string;
  level: TennisLevel | "";
  playFrequency: string;
  playFormat: string;
  hand: string;
  playingSince: string;
  status: "active" | "suspended";
  pointsBalance: number;
};

// ── Slay Point & Reward ─────────────────────────────────────────────────────

export type RewardCategory = "merch" | "product" | "session" | "voucher" | "experience";
export type RedemptionStatus = "pending" | "approved" | "fulfilled" | "rejected";
export type PointsReason = "attendance" | "purchase" | "redeem" | "adjustment" | "bonus";

export type AdminReward = {
  id: string;
  name: string;
  description: string;
  category: RewardCategory;
  image: string | null;
  pointsCost: number;
  /** null = tanpa batas. */
  stock: number | null;
  minTier: Tier;
  active: boolean;
  /** Jumlah penukaran yang disetujui/selesai. */
  redeemed: number;
};

export type AdminRedemption = {
  code: string;
  memberId: string;
  memberName: string;
  memberCode: string;
  memberTier: Tier;
  memberBalance: number;
  rewardName: string;
  rewardImage: string | null;
  rewardCategory: RewardCategory;
  points: number;
  /** Poin sudah dipotong saat member menukar (penukaran baru); false = dipotong saat disetujui (dicatat admin). */
  prepaid: boolean;
  status: RedemptionStatus;
  /** Produk / Merch: cara pengiriman, penerima, activity pengambilan, order ongkir. */
  delivery: {
    method: "jnt" | "instant" | "pickup";
    recipient: { name: string; phone: string; address: string | null; city: string | null; postalCode: string | null } | null;
    activity: { title: string; startsAt: string; venue: string } | null;
    order: { code: string; status: string; paid: boolean } | null;
  } | null;
  voucherCode: string | null;
  voucherValidUntil: string | null;
  note: string;
  createdAt: string; // ISO
  handledAt: string | null;
  handledBy: string | null;
};

export type LedgerEntry = {
  id: string;
  at: string; // ISO
  memberId: string;
  memberName: string;
  memberTier: Tier;
  reason: PointsReason;
  note: string;
  delta: number;
  /** Saldo member setelah transaksi ini. */
  balanceAfter: number;
  by: string;
};

export type TierBenefits = { tier: Tier; label: string; minPoints: number; benefits: string[]; members: number };

export type BonusKey = "signup" | "review" | "birthday" | "referral" | "testimonial" | "streak";

/** app_settings "points_rules" (+ "rupiah_per_point"). Semua angka bebas, bilangan bulat ≥ 0. */
export type PointRules = {
  attendance: Record<string, number>;
  checkInOnly: boolean;
  rupiahPerPoint: number;
  discountedProducts: boolean;
  redeemDiscount: { enabled: boolean; rupiahPerPoint: number; maxPercent: number };
  bonuses: { key: BonusKey; points: number; enabled: boolean }[];
  expiry: { months: number; remind: boolean; tierKeeps: boolean };
};

export type PointsOverview = {
  circulating: number;
  redeemedThisMonth: number;
  redemptionsThisMonth: number;
  redemptionsDelta: number | null;
  activeRewards: number;
  lowStock: number;
  pending: number;
  pendingOverdue: number;
};

export type MemberChoice = { id: string; name: string; code: string; tier: Tier; balance: number };

// ── Tennis Escape = Trip (BR-22) ───────────────────────────────────────────
export type TripStatus = "draft" | "published" | "cancelled" | "completed";

/** Activity dalam trip = sesi biasa (1 court/sesi) + info jual satuan. */
export type TripActivity = SessionRow & {
  tripOrder: number;
  /** Dijual satuan via Kuyy (harga = price). */
  soldSingle: boolean;
  singleQuota: number | null;
  kuyUrl: string;
  /** Peserta dari paket bundling / dari tiket satuan. */
  bundled: number;
  singles: number;
};

export type TripRundownItem = { id: string; day: string; time: string; title: string; location: string; sessionId: string | null };

export type TripPayment = {
  id: string;
  kind: import("@/lib/trips").TripPaymentKind;
  amount: number;
  receivedOn: string;
  accountId: string;
  accountName: string;
  proofName: string | null;
  hasProof: boolean;
  voided: boolean;
  voidReason: string | null;
  createdAt: string;
};

export type TripBooking = {
  id: string;
  memberId: string | null;
  memberCode: string;
  /** Kuy ID dari profil member ("" = tamu / belum diisi). */
  kuyId: string;
  name: string;
  phone: string;
  email: string;
  createdAt: string;
  cancelled: boolean;
  payments: TripPayment[];
  money: import("@/lib/trips").BookingMoney;
};

export type TripDetail = {
  id: string;
  slug: string;
  title: string;
  description: string;
  area: string;
  startsOn: string;
  endsOn: string;
  coverPath: string | null;
  /** Cover trip, atau foto activity pertama. */
  image: string;
  status: TripStatus;
  visibility: "public" | "members" | "link";
  showOnHomepage: boolean;
  showRundown: boolean;
  priceNormal: number;
  priceEarlyBird: number | null;
  earlyBirdUntil: string | null;
  packageQuota: number;
  minDp: number;
  inclusions: string[];
  /** trips.form_version — dikirim balik saat simpan; trip disimpan dari editor lain sesudahnya → simpan ditolak. Demo: null. */
  version: number | null;
  activities: TripActivity[];
  rundown: TripRundownItem[];
  bookings: TripBooking[];
};

/** Baris induk trip di daftar Activities. */
export type TripSummary = {
  sold: number;
  earlyBird: number;
  normal: number;
  /** Peserta satuan (Kuyy) di semua activity. */
  singles: number;
  unpaid: number;
  paidIn: number;
  outstanding: number;
  fullyPaid: number;
  dp: number;
  venues: number;
};

/** Sesi yang bisa diambil ke trip (modal 05x-5). */
export type TripCandidate = {
  id: string;
  title: string;
  typeLabel: string;
  date: string;
  start: string;
  end: string;
  venueName: string;
  capacity: number;
  booked: number;
  price: number;
  statusLabel: string;
  kuyUrl: string;
  /** Sudah terhubung ke trip lain → tidak bisa dipilih. */
  otherTrip: string | null;
};
