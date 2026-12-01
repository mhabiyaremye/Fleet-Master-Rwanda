import Input from "../../../shared/components/Input.jsx";
import Button from "../../../shared/components/Button.jsx";
import Alert from "../../../shared/components/Alert.jsx";
import Card from "../../../shared/components/Card.jsx";
import { MAX_VEHICLE_TEXT, MAX_ODOMETER, MIN_YEAR } from "./vehicle-registration.js";
import "./vehicle-registration.css";

export default function VehicleRegistration({
  plateNumber, setPlateNumber,
  make, setMake,
  model, setModel,
  year, setYear,
  currentOdometer, setCurrentOdometer,
  handleAddVehicle,
  saving = false,
  error = "",
  success = "",
}) {
  return (
    <section className="fmr-vehicle-registration" aria-labelledby="vehicle-registration-heading">
      <Card>
        <h2 id="vehicle-registration-heading">Register a vehicle</h2>
        <p className="fmr-vehicle-registration__intro">Enter the registration and vehicle details to add a vehicle to your fleet.</p>
        <form className="fmr-vehicle-registration__form" onSubmit={handleAddVehicle}>
          <Input id="plate-number" name="plate_number" label="Plate number" required maxLength={MAX_VEHICLE_TEXT}
            value={plateNumber} disabled={saving} onChange={(event) => setPlateNumber(event.target.value)} />
          <Input id="vehicle-make" name="make" label="Make" required maxLength={MAX_VEHICLE_TEXT}
            value={make} disabled={saving} onChange={(event) => setMake(event.target.value)} />
          <Input id="vehicle-model" name="model" label="Model" required maxLength={MAX_VEHICLE_TEXT}
            value={model} disabled={saving} onChange={(event) => setModel(event.target.value)} />
          <Input id="vehicle-year" name="year" label="Manufacturing year" type="number" required min={MIN_YEAR}
            max={new Date().getFullYear() + 1} step={1} value={year} disabled={saving}
            onChange={(event) => setYear(event.target.value)} />
          <Input id="current-odometer" name="current_odometer" label="Current odometer (km)" type="number"
            required min={0} max={MAX_ODOMETER} step={1} value={currentOdometer} disabled={saving}
            onChange={(event) => setCurrentOdometer(event.target.value)} hint="Enter the current whole-kilometre reading." />
          <div className="fmr-vehicle-registration__feedback">
            <Alert variant="error">{error}</Alert>
            <Alert variant="success">{success}</Alert>
          </div>
          <Button type="submit" loading={saving} loadingLabel="Registering…">Register vehicle</Button>
        </form>
      </Card>
    </section>
  );
}
