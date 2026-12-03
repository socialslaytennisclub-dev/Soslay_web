-- Tipe olahraga venue (admin Venues › Info venue, di sebelah "Tipe court"): tennis atau padel.
-- Venue yang sudah ada otomatis 'tennis'. Sama dengan VENUE_SPORTS di src/lib/venue-options.ts.
alter table venues add column sport text not null default 'tennis' check (sport in ('tennis', 'padel'));
