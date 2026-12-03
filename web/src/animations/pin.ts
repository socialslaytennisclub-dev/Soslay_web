import { useEffect, type RefObject } from "react";
import { gsap, ScrollSmoother, ScrollTrigger } from "@/lib/gsap";

/**
 * Pengganti `position: sticky` (tidak jalan di dalam ScrollSmoother karena konten di-transform).
 * Elemen menempel `offset` px dari atas selama `container` masih terlihat.
 */
export function pinWithin(el: HTMLElement, container: HTMLElement, offset = 96): () => void {
  const trigger = ScrollTrigger.create({
    trigger: el,
    start: `top top+=${offset}`,
    endTrigger: container,
    end: () => `bottom top+=${offset + el.offsetHeight}`,
    pin: true,
    pinSpacing: false,
    pinType: ScrollSmoother.get() ? "transform" : "fixed",
    invalidateOnRefresh: true,
  });
  return () => trigger.kill();
}

/**
 * Pengganti `position: sticky; bottom: 0` saat ScrollSmoother aktif (desktop/mouse; di layar sentuh
 * sticky CSS bawaan tetap dipakai). Elemen digeser naik supaya tetap di bawah layar selama posisi
 * aslinya di bawah layar, tapi tidak lebih tinggi dari atas `container`.
 * Panggil setelah ScrollSmoother dibuat (efek anak jalan sebelum MotionProvider — pakai setTimeout).
 */
export function stickToBottom(el: HTMLElement, container: HTMLElement): () => void {
  if (!ScrollSmoother.get()) return () => {};
  el.style.position = "relative";
  let current = 0;
  const update = () => {
    // Posisi asli = posisi terukur dikurangi geseran yang sedang dipakai (tanpa menghapus transform dulu →
    // tidak memaksa layout ulang tiap frame).
    const r = el.getBoundingClientRect();
    const bottom = r.bottom - current;
    const top = container.getBoundingClientRect().top;
    const shift = Math.max(Math.min(0, window.innerHeight - bottom), top - (r.top - current));
    if (shift === current) return;
    current = shift;
    el.style.transform = shift ? `translateY(${shift}px)` : "";
  };
  update();
  // Ditambahkan setelah ticker ScrollSmoother → membaca posisi konten frame ini.
  gsap.ticker.add(update);
  return () => {
    gsap.ticker.remove(update);
    el.style.position = "";
    el.style.transform = "";
  };
}

/** Hook: `ref` menempel di bawah layar sampai akhir elemen induknya (pengganti sticky saat ScrollSmoother aktif). */
export function useStickToBottom(ref: RefObject<HTMLElement | null>) {
  useEffect(() => {
    let stop: (() => void) | undefined;
    // Efek anak jalan sebelum ScrollSmoother dibuat (MotionProvider) → tunda satu tick.
    const id = window.setTimeout(() => {
      const el = ref.current;
      if (el?.parentElement) stop = stickToBottom(el, el.parentElement);
    }, 0);
    return () => {
      window.clearTimeout(id);
      stop?.();
    };
  }, [ref]);
}
