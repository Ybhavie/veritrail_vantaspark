import type { TestProfile } from "@/lib/profiles";

// What the nurse needs before drawing the sample: tube, cap colour, fasting and minimum volume.
export default function TubeInfo({ profile, volume }: { profile?: TestProfile; volume?: number | null }) {
  if (!profile) return null;
  const low = volume != null && !Number.isNaN(volume) && volume < Number(profile.min_volume_ml);
  return (
    <div className="space-y-2 rounded-2xl border border-white/10 bg-navy/60 p-4 text-sm">
      <p>
        <span className="text-soft">Tube: </span>
        <span className="font-semibold">{profile.tube_type}</span>
        <span className="text-soft">, cap colour </span>
        <span className="font-semibold">{profile.cap_colour}</span>
      </p>
      <p className="text-soft">
        At least {profile.min_volume_ml} ml. Keep between {profile.temp_min} and {profile.temp_max} C
        {profile.cold_store ? ", in the cold store" : ""}. Must reach the lab within {profile.max_hours} hours
        {profile.same_day ? ", on the same day" : ""}.
      </p>
      {profile.fasting ? <p className="font-semibold text-amber">Fasting test: check the patient has not eaten for 8 hours.</p> : null}
      {low ? (
        <p role="alert" className="font-semibold text-rose">
          Volume is below the minimum of {profile.min_volume_ml} ml for this test. Collect more if you can.
        </p>
      ) : null}
    </div>
  );
}
