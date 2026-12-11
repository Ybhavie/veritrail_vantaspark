"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { buttonClass } from "@/components/ui/Button";
import { demoLogin } from "@/lib/demoLogin";

// Opens the supervisor workspace, which can see every specimen.
export default function QuickDemo() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  return (
    <button
      className={buttonClass("primary")}
      disabled={busy}
      onClick={async () => {
        setBusy(true);
        const r = await demoLogin("supervisor");
        if (r.ok) {
          router.replace("/home");
          router.refresh();
        } else setBusy(false);
      }}
    >
      {busy ? "Opening" : "Quick demo"}
    </button>
  );
}
