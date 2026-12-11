import LabReport from "./LabReport";

export const metadata = { title: "Lab report | VeriTrail" };

export default async function LabReportPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <LabReport id={id} />;
}
