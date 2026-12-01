import Card from "../../../shared/components/Card.jsx";
import Button from "../../../shared/components/Button.jsx";
import Icon from "../../../shared/components/Icon.jsx";
import StatusBadge from "../../../shared/components/StatusBadge.jsx";
import { describeVehicleStatus } from "./vehicle-status.js";

const displayText = value => typeof value === "string" ? value.trim() : "";
const odometer = new Intl.NumberFormat("en-RW");

export default function VehicleCard({ vehicle, onView }) {
  const status = describeVehicleStatus(vehicle.status);
  const plate = displayText(vehicle.plate_number) || "Registration not recorded";
  const model = [displayText(vehicle.make), displayText(vehicle.model)].filter(Boolean).join(" ");
  const driver = [displayText(vehicle.firstname), displayText(vehicle.lastname)].filter(Boolean).join(" ");
  const hasOdometer = Number.isSafeInteger(vehicle.current_odometer) && vehicle.current_odometer >= 0;
  return <Card className="fmr-vehicle-card" role="listitem">
    <div className="fmr-vehicle-card__header">
      <span className="fmr-vehicle-card__icon"><Icon name="vehicle" /></span>
      <div className="fmr-vehicle-card__identity">
        <h3>{plate}</h3>
        <p>{model || "Make and model not recorded"}</p>
      </div>
    </div>
    <div className="fmr-vehicle-card__status"><StatusBadge variant={status.variant}>{status.label}</StatusBadge></div>
    <dl className="fmr-vehicle-card__details">
      <div><dt>Year</dt><dd>{Number.isSafeInteger(vehicle.year) ? vehicle.year : "Not available"}</dd></div>
      <div><dt>Odometer</dt><dd>{hasOdometer ? odometer.format(vehicle.current_odometer) + " km" : "Not available"}</dd></div>
      <div className="fmr-vehicle-card__driver"><dt>Assigned driver</dt><dd><Icon name="user" /><span>{vehicle.assigned_driver_id ? driver || "Name not available" : "Unassigned"}</span></dd></div>
    </dl>
    <div className="fmr-vehicle-card__actions">
      <Button variant="secondary" icon="details" onClick={() => onView(vehicle)} aria-label={`View details for ${plate}`}>View Details</Button>
    </div>
  </Card>;
}
