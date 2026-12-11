import VerifyProof from "./VerifyProof";

export const metadata = { title: "Verify a sample | VeriTrail" };

// Public proof page. The check runs from the visitor's browser, so the rate limit counts each visitor.
export default async function VerifyPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return <VerifyProof token={token} />;
}
