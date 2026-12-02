import Card from "../../../shared/components/Card.jsx";
import Icon from "../../../shared/components/Icon.jsx";
import Alert from "../../../shared/components/Alert.jsx";
import DocumentPreparation from "../documents/DocumentPreparation.jsx";
import {documentTypes} from "../documents/document-policy.js";
export default function VehicleDocuments({vehicleId,plate,busy=false}){
  return <Card className="fmr-vehicle-profile__section" data-document-owner={vehicleId}>
    <h3>Vehicle documents</h3>
    <Alert variant="info" title="Document storage not connected">This section is scoped to {plate}. Stored documents, downloads and expiry monitoring require the private document service. Do not select real confidential documents in this preview.</Alert>
    <div className="fmr-vehicle-profile__document-types">{documentTypes.vehicle.slice(0,5).map(label=><div key={label}><Icon name="details"/><span>{label}<small>Record unavailable</small></span></div>)}</div>
    <DocumentPreparation key={vehicleId} ownerType="vehicle" busy={busy}/>
  </Card>;
}
