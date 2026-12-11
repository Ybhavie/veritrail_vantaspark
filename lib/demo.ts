export type Role = "nurse" | "courier" | "lab" | "supervisor";

export const ROLE_INFO: Record<Role, { email: string; title: string; person: string; place: string; does: string }> = {
  nurse: {
    email: "nurse@veritrail.demo",
    title: "Nurse",
    person: "Anita Naik",
    place: "Pernem Rural Health Centre",
    does: "Register samples, print labels, send them and collect again when asked.",
  },
  courier: {
    email: "courier@veritrail.demo",
    title: "Courier",
    person: "Rohan Gawas",
    place: "North and South Goa routes",
    does: "Pick up and hand over samples, record cool box temperature, share location.",
  },
  lab: {
    email: "lab@veritrail.demo",
    title: "Lab staff",
    person: "Meera Kamat",
    place: "Panaji Regional Diagnostic Lab",
    does: "Confirm receipt, accept or reject with a reason, record the result.",
  },
  supervisor: {
    email: "supervisor@veritrail.demo",
    title: "Supervisor",
    person: "Dr Suresh Prabhu",
    place: "District health office",
    does: "Review journeys, settle conflicts, reassign and sign off reports.",
  },
};

export const ROLES = Object.keys(ROLE_INFO) as Role[];
