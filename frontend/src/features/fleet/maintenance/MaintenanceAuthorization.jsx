import Card from "../../../shared/components/Card.jsx";
import Button from "../../../shared/components/Button.jsx";
import Alert from "../../../shared/components/Alert.jsx";
export default function MaintenanceAuthorization({vehicle,busy=false,onPrepareBudget}){
  return <Card className="fmr-maintenance__authorization" data-authorization-vehicle={vehicle.vehicle_id}>
    <h3>Maintenance financial authorization</h3>
    <Alert variant="warning" title="Authorization not connected">No verified Finance authorization has been retrieved for this vehicle. Paid maintenance must ultimately require server-verified approval. The existing maintenance recording workflow does not enforce this yet.</Alert>
    <dl className="fmr-maintenance__record-details"><div><dt>Vehicle reference</dt><dd>{vehicle.plate_number||vehicle.vehicle_id}</dd></div><div><dt>Budget request</dt><dd>Not retrieved</dd></div><div><dt>Finance decision</dt><dd>Not retrieved</dd></div><div><dt>Approved amount (RWF)</dt><dd>Not retrieved</dd></div></dl>
    <Button variant="secondary" disabled={busy||!onPrepareBudget} onClick={()=>onPrepareBudget(vehicle.vehicle_id)}>Prepare maintenance budget</Button>
    <Button variant="secondary" disabled>Start authorized work unavailable</Button>
    <h4>Operational safety</h4><p>Do not dispatch an unsafe vehicle while awaiting Finance. A separate safety withdrawal service is not connected; follow the organization's immediate safety procedure.</p>
  </Card>;
}
