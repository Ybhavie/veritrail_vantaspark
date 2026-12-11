import { Suspense } from "react";
import NewSpecimenForm from "./NewSpecimenForm";

export const metadata = { title: "New specimen | VeriTrail" };

export default function NewSpecimenPage() {
  return (
    <Suspense fallback={null}>
      <NewSpecimenForm />
    </Suspense>
  );
}
