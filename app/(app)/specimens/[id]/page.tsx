import JourneyView from "./JourneyView";

export const metadata = { title: "Journey | VeriTrail" };

export default async function JourneyPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <JourneyView id={id} />;
}
