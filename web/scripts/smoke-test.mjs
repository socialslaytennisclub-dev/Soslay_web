/**
 * Smoke test HTTP: buka semua halaman website + admin dan cek status & isi minimum.
 *
 *   node scripts/smoke-test.mjs http://localhost:3000            → mode live (admin wajib login)
 *   node scripts/smoke-test.mjs http://localhost:3100 --demo     → mode demo (admin terbuka, data contoh)
 *
 * Tidak mengubah data apa pun — hanya GET.
 */
const base = (process.argv[2] ?? "http://localhost:3000").replace(/\/$/, "");
const demo = process.argv.includes("--demo");

const failures = [];
let passed = 0;

async function check(path, { status = 200, includes = [], excludes = [], location, contentType } = {}) {
  const started = Date.now();
  let res;
  let body = "";
  try {
    res = await fetch(base + path, { redirect: "manual", signal: AbortSignal.timeout(60_000) });
    body = res.status === 200 ? await res.text() : (await res.body?.cancel(), "");
  } catch (error) {
    failures.push(`${path} → ${error.message}`);
    console.log(`✗ ${path.padEnd(48)} ERROR ${error.message}`);
    return "";
  }
  const problems = [];
  const statuses = Array.isArray(status) ? status : [status];
  if (!statuses.includes(res.status)) problems.push(`status ${res.status} (harusnya ${statuses.join("/")})`);
  if (location && !(res.headers.get("location") ?? "").startsWith(location)) problems.push(`redirect ke ${res.headers.get("location")} (harusnya ${location}…)`);
  if (contentType && !(res.headers.get("content-type") ?? "").includes(contentType)) problems.push(`content-type ${res.headers.get("content-type")}`);
  for (const text of includes) if (!body.includes(text)) problems.push(`tidak ada teks "${text}"`);
  for (const text of excludes) if (body.includes(text)) problems.push(`masih ada teks "${text}"`);
  const ms = Date.now() - started;
  if (problems.length) {
    failures.push(`${path} → ${problems.join("; ")}`);
    console.log(`✗ ${path.padEnd(48)} ${problems.join("; ")}`);
  } else {
    passed++;
    console.log(`✓ ${path.padEnd(48)} ${res.status} ${ms}ms`);
  }
  return body;
}

/** Href pertama yang cocok di HTML (slug yang benar-benar tampil), selain halaman tambah/export. */
const firstHref = (html, prefix) =>
  [...html.matchAll(/href="([^"#?]+)"/g)]
    .map((m) => m[1])
    .find((href) => href.startsWith(prefix) && href.length > prefix.length && !/\/(new|export)$/.test(href) && href.split("/").length === prefix.split("/").length);

console.log(`Smoke test ${base} (${demo ? "demo" : "live"})\n── Website`);
await check("/", { includes: ["SOSLAY"] });
// Data demo selalu punya sesi mendatang. Di data live bisa kosong (antar jadwal): halaman wajib
// menampilkan tombol booking ATAU pesan "belum ada jadwal" — tidak boleh dua-duanya hilang.
const activity = await check("/activity", { includes: demo ? ["Book a Session"] : [] });
if (activity && !demo && !/Book a Session|No upcoming sessions yet|No sessions in this category yet/.test(activity)) {
  failures.push("/activity → tidak ada tombol booking maupun pesan jadwal kosong");
  console.log(`✗ ${"/activity (booking / jadwal kosong)".padEnd(48)} keduanya tidak ada`);
}
// Link lama filter tipe → halaman per tipe (next.config redirects).
await check("/activity?type=weekly-mabar", { status: 307, location: "/activity/mabar" });
await check("/activity?type=social", { status: 307, location: "/activity/social" });
for (const type of ["mabar", "event", "escape", "coaching", "social"]) await check(`/activity/${type}`, { includes: ["Soslay Activities"] });
await check("/activity/tidak-ada", { status: 404 });
// Prototipe lab: wajib tertutup di hasil build biasa (hanya terbuka di `next dev` & preview Vercel).
await check("/lab/rekam-pintar", { status: 404 });
const venues = await check("/venue");
// ?city= dilayani halaman statis per kota (rewrite) → HTML awal sudah terfilter. Nama venue hanya
// pasti di data demo; di live cukup cek halamannya terbuka.
await check("/venue?city=bali", demo ? { includes: ["Kula Mani Tennis Village"], excludes: [">AYANA Midplaza Jakarta</h3>"] } : {});
const venuePath = firstHref(venues, "/venue/");
if (venuePath) await check(venuePath, { includes: ["Upcoming", "Moments from"] });
else failures.push("/venue → tidak ada link venue");
await check("/venue/common-grounds-menteng", { includes: ["View Participant Guideline", "Become a Member"] });
await check("/venue/common-grounds-menteng/guide", { includes: ["Participant Guideline", "What to wear?"] });
const shop = await check("/shop", { includes: ["Rp", "T-Shirt", "Best Seller"] });
const productPath = firstHref(shop, "/shop/");
// Halaman detail menulis harga "IDR 220.000" (Figma Website v2).
if (productPath) await check(productPath, { includes: ["IDR", "SOSLAY Shop", "Add to Bag"] });
else failures.push("/shop → tidak ada link produk");
await check("/masuk", { includes: ["Sign In"] });
await check("/masuk/admin", { includes: ["Masuk ke Dashboard", "Area tim"] });
await check("/daftar", { includes: ["Create Account"] });
await check("/akun", demo ? {} : { status: 307, location: "/masuk?next=" });
if (!demo) await check("/akun/order", { status: 307, location: "/masuk?next=" });
await check("/auth/undangan");
await check("/keranjang", { status: [307, 308], location: "/akun/order" });
await check("/halaman-yang-tidak-ada", { status: 404 });
if (!activity) failures.push("/activity kosong");

console.log("── Admin");
const adminPaths = [
  "/admin",
  "/admin?range=52",
  "/admin/members",
  "/admin/members?tab=new&tier=gold",
  "/admin/activities",
  "/admin/activities?tab=completed",
  "/admin/activities/new",
  "/admin/orders",
  "/admin/orders?tab=to_process",
  "/admin/venues",
  "/admin/venues/new",
  "/admin/products",
  "/admin/products/new",
  "/admin/konten",
  "/admin/konten?tab=gallery",
  "/admin/konten?tab=community",
  "/admin/konten?tab=pages",
  "/admin/settings",
  "/admin/settings?tab=membership",
  "/admin/settings?tab=payment",
  "/admin/settings?tab=notifications",
  "/admin/settings?tab=integrations",
  "/admin/points",
  "/admin/points?reward=new",
  "/admin/points?tab=redemptions",
  "/admin/points?tab=redemptions&code=new",
  "/admin/points?tab=rules",
  "/admin/points?tab=history",
  "/admin/points?tab=history&reason=attendance",
  "/admin/keuangan",
  "/admin/keuangan/transaksi",
  "/admin/keuangan/transaksi?tab=expense&src=manual",
  "/admin/keuangan/transaksi/import",
  "/admin/keuangan/laba-rugi",
  "/admin/keuangan/laba-rugi?mode=quarter",
  "/admin/keuangan/event",
  "/admin/keuangan/neraca",
  "/admin/keuangan/tahunan",
  "/admin/keuangan/pengaturan",
];

if (!demo) {
  // Tanpa login semua halaman admin harus diarahkan ke login admin (dan tidak membocorkan data).
  for (const p of [...adminPaths, "/admin/members/export", "/admin/orders/SOS-2309/label", "/admin/points/export", "/admin/keuangan/export", "/admin/keuangan/cetak"]) await check(p, { status: 307, location: "/masuk/admin?next=" });
} else {
  for (const p of adminPaths) await check(p);
  const members = await check("/admin/members?tab=all");
  const memberPath = firstHref(members, "/admin/members/");
  if (!memberPath) failures.push("/admin/members → tidak ada link detail member");
  if (memberPath) {
    await check(memberPath, { includes: ["Tennis profile"] });
    // Detail member per tab (?tab=) — catatan internal & review punya tab sendiri.
    await check(`${memberPath}?tab=catatan`, { includes: ["Catatan internal"] });
    await check(`${memberPath}?tab=aktivitas`, { includes: ["Riwayat aktivitas"] });
    await check(`${memberPath}?tab=review`, { includes: ["Review yang diberikan"] });
    await check(`${memberPath}/edit`, { includes: ["Slay Point"] });
  }
  const sessions = await check("/admin/activities?tab=upcoming");
  const sessionPath = firstHref(sessions, "/admin/activities/s");
  if (sessionPath) {
    await check(sessionPath, { includes: ["Peserta"] });
    await check(`/admin/activities/new?from=${sessionPath.split("/").pop()}`);
  }
  // Tennis Escape = Trip (BR-22): baris trip di daftar, form, peserta & pembayaran, Keuangan, halaman member.
  const tripList = await check("/admin/activities?type=trip", { includes: ["Rally in Paradise", "TRIP"] });
  const tripPath = firstHref(tripList, "/admin/activities/trip/");
  if (tripPath) {
    const tripId = tripPath.split("/").pop();
    await check(`/admin/activities/trip/${tripId}`, { includes: ["Activities dalam trip", "Rundown", "Paket bundling"] });
    await check(`/admin/activities/trip/${tripId}/peserta`, { includes: ["Peserta bundling", "Sisa tagihan", "Catat pembayaran"] });
    await check(`/admin/keuangan/transaksi?m=all&trip=${tripId}`, { includes: ["Rally in Paradise"] });
    // Detail trip Keuangan: pendapatan & biaya = baris Trip di Per event (bulan trip dimulai).
    const tripFin = await check(`/admin/keuangan/trip/${tripId}`, { includes: ["Rincian trip", "Kaitkan transaksi", "Catat pengeluaran trip"] });
    const perEventPath = tripFin.match(/href="(\/admin\/keuangan\/event\?m=\d{4}-\d{2}&amp;kind=trip)"/)?.[1]?.replace(/&amp;/g, "&");
    if (!perEventPath) failures.push(`/admin/keuangan/trip/${tripId} → tidak ada link kembali ke Per event`);
    else {
      const row = (await check(perEventPath)).split(`href="/admin/keuangan/trip/${tripId}"`)[1] ?? "";
      const [revenue, cost] = [...row.matchAll(/>(\d{1,3}(?:\.\d{3})+)</g)].map((m) => m[1]);
      if (!revenue || !tripFin.includes(`Rp${revenue}`) || (cost && !tripFin.includes(`Rp${cost}`))) failures.push(`detail trip ≠ baris Per event (${revenue} / ${cost})`);
    }
  } else failures.push("/admin/activities?type=trip → tidak ada link trip");
  await check("/admin/activities/trip/new", { includes: ["Buat trip", "Tambah activity"] });
  if (demo) {
    await check("/akun/aktivitas", { includes: ["Special event", "Rally in Paradise"] });
    await check("/akun/trip/rally-in-paradise-bali", { includes: ["Paket kamu", "Rundown"] });
  }
  const orders = await check("/admin/orders");
  const orderCode = orders.match(/SOS-\d{3,}/)?.[0];
  if (!orderCode) failures.push("/admin/orders → tidak ada kode order");
  if (orderCode) {
    await check(`/admin/orders?order=${orderCode}`, { includes: [orderCode] });
    await check(`/admin/orders/${orderCode}/label`, { includes: [orderCode] });
  }
  const productAdmin = await check("/admin/products");
  const productEdit = firstHref(productAdmin, "/admin/products/");
  if (productEdit) await check(productEdit, { includes: ["Harga"] });
  else failures.push("/admin/products → tidak ada link edit produk");
  const venueAdmin = await check("/admin/venues");
  const venueEdit = firstHref(venueAdmin, "/admin/venues/");
  if (venueEdit) await check(venueEdit, { includes: ["Lapangan"] });
  else failures.push("/admin/venues → tidak ada link edit venue");
  await check("/admin/members/export?tier=gold", { contentType: "text/csv" });
  await check("/admin/konten?tab=community", { includes: ["Testimoni komunitas", "Tambah testimoni", "Post Instagram"] });
  const productEditor = await check("/admin/products/new", { includes: ["Subjudul kartu", "Foto kartu Shop"] });
  if (!productEditor.includes("Enamel Pin")) failures.push("/admin/products/new → kategori Enamel Pin tidak ada");
  // Slay Point & Reward: editor reward, panel penukaran, aturan, tier + riwayat, export.
  const rewards = await check("/admin/points", { includes: ["Katalog reward", "Poin beredar"] });
  const rewardId = [...rewards.matchAll(/\/admin\/points\?reward=([\w-]+)/g)].map((m) => m[1]).find((id) => id !== "new");
  if (rewardId) await check(`/admin/points?reward=${rewardId}`, { includes: ["Edit reward", "Harga poin"] });
  else failures.push("/admin/points → tidak ada link reward");
  const queue = await check("/admin/points?tab=redemptions", { includes: ["Penukaran"] });
  const rdm = queue.match(/RDM-\d{4}/)?.[0];
  if (rdm) await check(`/admin/points?tab=redemptions&code=${rdm}`, { includes: ["Saldo member sekarang"] });
  else failures.push("/admin/points?tab=redemptions → tidak ada kode penukaran");
  await check("/admin/points?tab=rules", { includes: ["Poin kehadiran per tipe sesi", "Bonus massal"] });
  await check("/admin/points?tab=history", { includes: ["Edit tier &amp; benefit", "Riwayat poin"] });
  await check("/admin/points/export?reason=attendance", { contentType: "text/csv" });
  // Keuangan (ADM-18): laporan, neraca seimbang, detail event, export & cetak.
  await check("/admin/keuangan?m=2026-10", { includes: ["Ringkasan keuangan", "Saldo per akun", "Transaksi terbaru"] });
  await check("/admin/keuangan/laba-rugi?m=2026-10", { includes: ["Laporan laba rugi", "LABA BERSIH", "Sorotan"] });
  await check("/admin/keuangan/neraca?m=2026-10", { includes: ["Seimbang", "TOTAL ASET"] });
  const events = await check("/admin/keuangan/event?m=2026-10", { includes: ["Laba per sesi"] });
  const eventPath = firstHref(events, "/admin/keuangan/event/");
  if (eventPath) await check(eventPath, { includes: ["Transaksi terkait"] });
  else failures.push("/admin/keuangan/event → tidak ada link detail event");
  await check("/admin/keuangan/export?reports=transactions&format=csv&m=2026-10", { contentType: "text/csv" });
  await check("/admin/keuangan/export?reports=pnl,balance,journal&m=2026-10", { contentType: "spreadsheetml" });
  await check("/admin/keuangan/cetak?reports=pnl&m=2026-10", { includes: ["Laba rugi"] });
}

console.log(`\n${passed} lolos · ${failures.length} gagal`);
if (failures.length) {
  console.log(failures.map((f) => `  - ${f}`).join("\n"));
  process.exitCode = 1;
}
