import { useState } from "react";
import fleetPhoto from "../../assets/images/fleet-login.jpg";

// Licensed local asset. Vite emits a fingerprinted URL; no remote image request.
export default function FleetPhoto() {
  const [failed, setFailed] = useState(false);
  if (failed) return null;
  return <img className="fmr-auth-hero__photo" src={fleetPhoto}
    width="1440" height="960" alt="" aria-hidden="true"
    decoding="async" referrerPolicy="no-referrer" onError={() => setFailed(true)} />;
}
