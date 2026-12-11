"use client";

import { usePathname } from "next/navigation";

export default function Background() {
  const path = usePathname();
  const calm = path !== "/" && path !== "/login";
  return (
    <div aria-hidden className="no-print pointer-events-none fixed inset-0 z-0 overflow-hidden">
      <div
        className="blob drift-a"
        style={{ width: "46vw", height: "46vw", left: "-12vw", top: "-14vw", background: "#a9186d", opacity: calm ? 0.28 : 0.55 }}
      />
      <div
        className="blob drift-b"
        style={{ width: "40vw", height: "40vw", right: "-10vw", top: "18vh", background: "#2f1454", opacity: calm ? 0.45 : 0.7 }}
      />
      <div
        className="blob drift-c"
        style={{ width: "34vw", height: "34vw", left: "28vw", bottom: "-16vw", background: "#9039e5", opacity: calm ? 0.18 : 0.38 }}
      />
      <div className="grain" />
    </div>
  );
}
