import AuditReport from "./AuditReport";

export const metadata = { title: "Audit report | VeriTrail" };

export default async function AuditReportPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <AuditReport id={id} />;
}
