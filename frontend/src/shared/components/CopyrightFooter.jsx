import { PRODUCT_OWNERSHIP, COPYRIGHT_NOTICE } from "../config/ownership.js";
import "./CopyrightFooter.css";

/** Application-wide legal attribution; intentionally not configurable by tenants. */
export default function CopyrightFooter() {
  return (
    <footer className="fmr-copyright-footer" aria-label="Product ownership">
      <p className="fmr-copyright-footer__product">{PRODUCT_OWNERSHIP.product}</p>
      <p className="fmr-copyright-footer__notice">{COPYRIGHT_NOTICE}</p>
      <p className="fmr-copyright-footer__description">Proprietary fleet management software.</p>
    </footer>
  );
}
