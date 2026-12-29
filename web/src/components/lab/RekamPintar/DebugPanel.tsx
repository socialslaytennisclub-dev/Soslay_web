"use client";

import { useState } from "react";
import { downloadBlob, megabytes } from "@/lib/rekam-pintar/camera";
import type { LogEntry, RecStatus } from "@/lib/rekam-pintar/recorder";
import { DEFAULT_SETTINGS, SETTING_FIELDS, type RecSettings } from "@/lib/rekam-pintar/settings";
import styles from "./DebugPanel.module.css";

type Props = {
  settings: RecSettings;
  status: RecStatus | null;
  /** Info pembaca pose: GPU / CPU / galat. */
  pose: string;
  /** Baris terakhir saja; log lengkapnya lewat getLog. */
  log: LogEntry[];
  recording: boolean;
  fullFile: File | null;
  onSettings: (settings: RecSettings) => void;
  /** Hanya di luar rekaman. */
  onTestFile?: (file: File) => void;
  getLog: () => unknown;
};

const MODE = { siaga: "siaga", servis: "rekam (menunggu servis)", rally: "rekam (rally)", jeda: "jeda" } as const;

/** Panel uji: status, angka yang bisa diubah, mode uji dari file, dan unduhan log. */
export function DebugPanel({ settings, status, pose, log, recording, fullFile, onSettings, onTestFile, getLog }: Props) {
  const [open, setOpen] = useState(false);
  const rows: [string, string][] = [
    ["Status", status ? MODE[status.state] : "belum mulai"],
    ["Waktu", status ? `${status.t.toFixed(1)} dtk` : "–"],
    ["Fps rekam / analisis", status ? `${status.fps.toFixed(0)} / ${status.detectFps.toFixed(1)}` : "–"],
    ["Klip / memori", status ? `${(status.clipBytes / 1e6).toFixed(1)} MB / ${megabytes(status.bufferBytes)}` : "–"],
    ["Pemain terlihat", status ? String(status.players.length) : "–"],
    ["Pose", pose],
    ["Alasan mulai", status?.lastStart ?? "–"],
    ["Alasan berhenti", status?.lastStop ?? "–"],
  ];

  return (
    <div className={styles.root} data-open={open}>
      <button type="button" className={styles.toggle} onClick={() => setOpen(!open)} aria-expanded={open}>
        {open ? "Tutup debug" : "Debug"}
      </button>
      {open && (
        <div className={styles.body}>
          <dl className={styles.rows}>
            {rows.map(([label, value]) => (
              <div key={label}>
                <dt>{label}</dt>
                <dd>{value}</dd>
              </div>
            ))}
          </dl>
          {onTestFile && (
            <label className={styles.file}>
              Mode uji: pilih video match
              <input
                type="file"
                accept="video/*"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = "";
                  if (file) onTestFile(file);
                }}
              />
            </label>
          )}
          <fieldset className={styles.fields}>
            <legend>Angka</legend>
            {SETTING_FIELDS.map(({ key, label, min, max, step }) => (
              <label key={key}>
                <span>{label}</span>
                <input
                  type="number"
                  inputMode="decimal"
                  min={min}
                  max={max}
                  step={step}
                  defaultValue={settings[key]}
                  key={`${key}-${settings[key]}`}
                  disabled={recording && key === "bitrateMbps"}
                  onBlur={(e) => {
                    const value = e.target.valueAsNumber;
                    if (Number.isFinite(value)) onSettings({ ...settings, [key]: Math.min(max, Math.max(min, value)) });
                    else e.target.value = String(settings[key]);
                  }}
                />
              </label>
            ))}
            <label>
              <span>Simpan rekaman penuh</span>
              <input type="checkbox" checked={settings.saveFull} disabled={recording} onChange={(e) => onSettings({ ...settings, saveFull: e.target.checked })} />
            </label>
            <button type="button" onClick={() => onSettings({ ...DEFAULT_SETTINGS, saveFull: settings.saveFull })}>
              Kembalikan angka awal
            </button>
          </fieldset>
          <div className={styles.actions}>
            <button type="button" disabled={!log.length} onClick={() => downloadBlob(new Blob([JSON.stringify(getLog(), null, 2)], { type: "application/json" }), `rekam-pintar-log-${Date.now()}.json`)}>
              Unduh log
            </button>
            {fullFile && (
              <button type="button" onClick={() => downloadBlob(fullFile, fullFile.name)}>
                Unduh rekaman penuh ({megabytes(fullFile.size)})
              </button>
            )}
          </div>
          <ol className={styles.log}>
            {log.toReversed().map((entry, i) => (
                <li key={`${entry.t}-${entry.event}-${i}`}>
                  <time>{entry.t.toFixed(1)}</time> <b>{entry.event}</b> {entry.detail}
                </li>
              ))}
          </ol>
        </div>
      )}
    </div>
  );
}
