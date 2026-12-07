/** Original vector brand mark. Pair with visible product text. */
export default function FleetMasterLogo({ className }) {
  return (
    <svg className={className} data-brand="fleet-master" viewBox="0 0 96 96"
      width="96" height="96" fill="none" aria-hidden="true" focusable="false">
      <path fill="currentColor" d="M18 76V20H80L68 34H32V45H59L47 59H32V76H18Z" />
      <path fill="var(--fmr-logo-accent, currentColor)" d="M44 76L76 39V59L61 76H44Z" />
    </svg>
  );
}
