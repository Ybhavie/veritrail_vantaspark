import SpecimenFilters from "./SpecimenFilters";
import SupervisorDashboard from "./SupervisorDashboard";

export const metadata = { title: "Supervisor | VeriTrail" };

export default function SupervisorPage() {
  return (
    <>
      <SupervisorDashboard />
      <SpecimenFilters />
    </>
  );
}
