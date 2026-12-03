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
  const update = () => {
    el.style.transform = "";
    const r = el.getBoundingClientRect();
    const top = container.getBoundingClientRect().top;
    const shift = Math.max(Math.min(0, window.innerHeight - r.bottom), top - r.top);
    if (shift) el.style.transform = `translateY(${shift}px)`;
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
