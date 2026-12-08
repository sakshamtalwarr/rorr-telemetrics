import {
  ShieldCheck,
  Key,
  Activity,
  AlertTriangle,
  AlertOctagon,
} from "lucide-react";

import GlassCard from "../common/GlassCard";
import StatusPill from "./StatusPill";

export default function SubsystemArray({
  liveData,
}) {

  return (
    <GlassCard className="p-6 xl:col-span-2">

      <h3 className="
        text-sm
        font-bold
        flex items-center
        gap-3
        mb-6
        uppercase
        tracking-widest
        text-slate-200
      ">

        <ShieldCheck
          className="
            w-5 h-5
            text-emerald-400
          "
        />

        Subsystem Array

      </h3>


      <div className="
        grid
        grid-cols-2
        md:grid-cols-4
        gap-4
      ">

        <StatusPill
          title="Ignition"
          active={liveData.ignition}
          icon={Key}
        />

        {/* Charging, side stand, kill switch and contactors are omitted: Oben's
            cloud never reports them (always false). */}





        <StatusPill
          title="Safe Mode"
          active={liveData.safeMode}
          icon={AlertTriangle}
          colorClass="text-orange-400"
          danger
        />

        <StatusPill
          title="Immobilized"
          active={liveData.immobilize}
          icon={AlertOctagon}
          colorClass="text-red-400"
          danger
        />

      </div>

    </GlassCard>
  );
}