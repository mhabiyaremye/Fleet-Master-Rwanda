import StatCard from "../../../shared/components/StatCard.jsx";

export default function FleetOverview({
  availableVehicles,
  vehiclesInuse,
  vehiclesOutofService,
  vehiclesInmaintenance,
}) {
  const statistics = [
    { label: "Available Vehicles", value: availableVehicles, variant: "success" },
    { label: "Vehicles In Use", value: vehiclesInuse, variant: "info" },
    { label: "Out of Service", value: vehiclesOutofService, variant: "danger" },
    { label: "Under Maintenance", value: vehiclesInmaintenance, variant: "warning" },
  ];

  return (
    <section className="fleet-status-overview" aria-label="Fleet overview statistics">
      {statistics.map(({ label, value, variant }) => (
        <StatCard key={label} label={label} value={value} variant={variant} />
      ))}
    </section>
  );
}
