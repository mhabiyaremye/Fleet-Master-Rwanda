import StatCard from "../../../shared/components/StatCard.jsx";

export default function FleetOverview({
  availableVehicles,
  vehiclesInuse,
  vehiclesOutofService,
  vehiclesInmaintenance,
}) {
  const statistics = [
    { label: "Available Vehicles", icon: "vehicle", value: availableVehicles, variant: "success" },
    { label: "Vehicles In Use", icon: "route", value: vehiclesInuse, variant: "info" },
    { label: "Out of Service", icon: "alert", value: vehiclesOutofService, variant: "danger" },
    { label: "Under Maintenance", icon: "maintenance", value: vehiclesInmaintenance, variant: "warning" },
  ];

  return (
    <section className="fmr-fleet-overview" aria-label="Fleet overview">
      <header className="fmr-fleet-overview__header"><h2>Fleet overview</h2><p>Vehicle availability and operational status.</p></header>
      <div className="fleet-status-overview">
      {statistics.map(({ label, value, variant, icon }) => (
        <StatCard key={label} label={label} value={value} variant={variant} icon={icon} />
      ))}
      </div>
    </section>
  );
}
