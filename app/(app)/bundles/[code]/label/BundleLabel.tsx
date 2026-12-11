"use client";

import QRCode from "qrcode";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/Button";

// The QR holds only the bundle code, never patient details.
export default function BundleLabel({ code }: { code: string }) {
  const [qr, setQr] = useState<string | null>(null);
  useEffect(() => {
    QRCode.toDataURL(`VT:B:${code}`, { margin: 1, width: 320, errorCorrectionLevel: "M" }).then(setQr, () => setQr(null));
  }, [code]);
  return (
    <div className="roomy mx-auto max-w-sm">
      <article aria-label={`Bundle label ${code}`} className="rounded-2xl bg-white p-5 text-black shadow-xl print:shadow-none">
        <p className="text-xs font-semibold uppercase">VeriTrail bundle</p>
        <p className="font-mono text-3xl font-bold tracking-wider">{code}</p>
        {qr ? <img src={qr} alt={`QR code for bundle ${code}`} className="mt-3 w-full" /> : null}
        <p className="mt-2 text-xs">Courier: scan or type this code once to pick up every tube inside.</p>
      </article>
      <Button className="no-print mt-4 w-full" onClick={() => window.print()}>Print label</Button>
    </div>
  );
}
