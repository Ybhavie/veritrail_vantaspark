import BrandMark from "./BrandMark";

export default function Footer() {
  return (
    <footer className="no-print mt-auto border-t border-white/10 px-5 py-8 text-sm text-soft">
      <div className="mx-auto flex max-w-6xl flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <p className="flex items-center gap-2">
          <BrandMark height={22} decorative />
          <span><span className="font-display font-semibold text-white">VeriTrail</span> by Team Vantaspark</span>
        </p>
        <p>All names, patients and places in the demo are fictional.</p>
      </div>
    </footer>
  );
}
