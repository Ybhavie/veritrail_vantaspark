import LabelView from "./LabelView";

export const metadata = { title: "Label | VeriTrail" };

export default async function LabelPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <LabelView id={id} />;
}
