import BundleLabel from "./BundleLabel";

export const metadata = { title: "Bundle label | VeriTrail" };

export default async function BundleLabelPage({ params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  return <BundleLabel code={decodeURIComponent(code)} />;
}
