import Card from "../../../shared/components/Card.jsx";
import Button from "../../../shared/components/Button.jsx";
import Icon from "../../../shared/components/Icon.jsx";
import {documentTypes} from "./document-policy.js";
export default function DriverDocuments({employeeId}){
  return <Card className="fmr-driver__section" data-driver-document-owner={employeeId}>
    <h3>Driver documents</h3><p>Private document retrieval and review are not connected. These are document categories, not uploaded files. Drivers will upload their own documents through their dashboard.</p>
    <div className="fmr-driver__document-types">{documentTypes.driver.map(label=><div key={label}><Icon name="details"/><span>{label}<small>Record unavailable</small></span></div>)}</div>
    <dl className="fmr-document-review"><div><dt>Verification</dt><dd>Not retrieved</dd></div><div><dt>Expiry</dt><dd>Not retrieved</dd></div><div><dt>Reviewer notes</dt><dd>Not retrieved</dd></div></dl>
    <div className="fmr-document-actions">{["Request document","Download document","Verify document","Return for correction"].map(label=><Button key={label} variant="secondary" disabled>{label} unavailable</Button>)}</div>
  </Card>;
}
