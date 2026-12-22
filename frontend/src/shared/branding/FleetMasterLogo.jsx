/** Responsive vector rendition of the original Fleet Master Rwanda brand mark.
 * Keep the angled F and separate horizontal teal speed bar; use currentColor
 * for the F so the same geometry works on both navy and light surfaces.
 */
export default function FleetMasterLogo({ className }) {
  return (
    <svg className={className} data-brand="fleet-master" viewBox="0 0 100 76"
      width="100" height="76" fill="none" aria-hidden="true" focusable="false">
      <path fill="currentColor" d="M3 73 18.5 5H99L87.5 20H34L31 32H81.5L70 46H28L22 73Z" />
      <path fill="var(--fmr-logo-accent, currentColor)" d="M37 56H88.5L76 70.5H26Z" />
    </svg>
  );
}
