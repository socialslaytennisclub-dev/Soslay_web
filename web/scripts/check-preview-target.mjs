/**
 * Pengaman workflow "Migrasi database preview" (.github/workflows/preview-db-migrate.yml):
 * berhenti (exit 1) kecuali DATABASE_URL jelas menunjuk ke project Supabase PREVIEW dan tidak
 * menyebut project production. Alamat database tidak pernah dicetak.
 *
 *   DATABASE_URL=… PREVIEW_SUPABASE_REF=… PRODUCTION_SUPABASE_REF=… node scripts/check-preview-target.mjs
 *
 * *_SUPABASE_REF = Reference ID project (20 huruf/angka, Supabase → Project Settings → General).
 * Ref muncul di alamat database, baik koneksi langsung (db.<ref>.supabase.co) maupun pooler
 * (user postgres.<ref>) — host pooler sama untuk semua project, jadi yang dicek ref-nya. Alamat
 * tanpa ref preview (mis. host berupa IP) ikut ditolak.
 */
const fail = (message) => {
  console.error(`✗ ${message} Migrasi ke database preview dibatalkan.`);
  process.exit(1);
};

const readRef = (name) => {
  const ref = process.env[name]?.trim().toLowerCase();
  if (!ref) fail(`Secret ${name} kosong — target tidak bisa dipastikan.`);
  if (!/^[a-z0-9]{20}$/.test(ref)) fail(`Secret ${name} bukan Reference ID Supabase (20 huruf/angka).`);
  return ref;
};

const dbUrl = process.env.DATABASE_URL?.trim();
if (!dbUrl) fail("Secret PREVIEW_DATABASE_URL kosong.");
const previewRef = readRef("PREVIEW_SUPABASE_REF");
const productionRef = readRef("PRODUCTION_SUPABASE_REF");
if (previewRef === productionRef) fail("PREVIEW_SUPABASE_REF sama dengan PRODUCTION_SUPABASE_REF.");

let target;
try {
  const url = new URL(dbUrl);
  url.password = ""; // ref dicari di host, user & parameter — bukan di password
  target = /^postgres(ql)?:$/.test(url.protocol) && decodeURIComponent(url.href).toLowerCase();
} catch {}
if (!target) fail("Secret PREVIEW_DATABASE_URL bukan alamat Postgres yang valid.");
if (target.includes(productionRef)) fail("Secret PREVIEW_DATABASE_URL menunjuk ke database PRODUCTION.");
if (!target.includes(previewRef)) fail("Secret PREVIEW_DATABASE_URL tidak menunjuk ke project preview (PREVIEW_SUPABASE_REF).");

console.log("✓ Target database = project preview.");
