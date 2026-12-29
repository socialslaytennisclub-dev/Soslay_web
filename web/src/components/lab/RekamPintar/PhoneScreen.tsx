import type { ReactNode } from "react";
import { Text } from "@/components/ui";
import styles from "./RekamPintar.module.css";

type Props = { back?: { label: string; onClick: () => void }; title: string; subtitle?: string; children: ReactNode };

/** Kerangka layar tegak (RL-1b, RL-5, RL-7, RL-10): kepala putih + isi. */
export function PhoneScreen({ back, title, subtitle, children }: Props) {
  return (
    <main className={styles.phone}>
      <header className={styles.head}>
        {back && (
          <button type="button" className={styles.back} onClick={back.onClick}>
            ‹ {back.label}
          </button>
        )}
        <Text as="h1" variant="subtitle-20" tone="primary">
          {title}
        </Text>
        {subtitle && <p className={styles.note}>{subtitle}</p>}
      </header>
      <div className={styles.content}>{children}</div>
    </main>
  );
}
