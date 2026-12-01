import { useState } from "react";

// Photo: Ruiyang Zhang, Pexels #3717291. Temporary CDN delivery for staging.
// Keep the source URL fixed and never attach account or session information.
const source = "https://images.pexels.com/photos/3717291/pexels-photo-3717291.jpeg";
const photo = width => source + "?auto=compress&cs=tinysrgb&w=" + width;

export default function FleetPhoto() {
  const [failed, setFailed] = useState(false);
  if (failed) return null;
  return <img className="fmr-auth-hero__photo" src={photo(960)}
    srcSet={[480, 960, 1440].map(width => photo(width) + " " + width + "w").join(", ")}
    sizes="(max-width: 760px) 100vw, 50vw"
    width="1440" height="960" alt="" aria-hidden="true"
    decoding="async" referrerPolicy="no-referrer" onError={() => setFailed(true)} />;
}
