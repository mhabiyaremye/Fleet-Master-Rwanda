import "./FleetIllustration.css";

/** Original, decorative fleet-yard illustration. No remote imagery or fabricated live data. */
export default function FleetIllustration() {
  return (
    <svg className="fmr-auth-illustration" viewBox="0 0 560 280" xmlns="http://www.w3.org/2000/svg" aria-hidden="true" focusable="false">
      <rect width="560" height="280" rx="20" fill="#263c53"/>
      <circle cx="451" cy="54" r="25" fill="#e5bc82"/>
      <path d="M0 117Q88 36 187 104T378 95T560 89V180H0Z" fill="#35566a"/>
      <path d="M0 145Q88 79 193 141T398 122T560 132V208H0Z" fill="#426674"/>
      <path d="M0 169h560v91H0z" fill="#58737c"/>
      <path d="M0 206h560v74H0z" fill="#172b3d"/>
      <path d="M0 206h560M0 273h560" stroke="#b1c1c8" strokeWidth="2"/>
      <path d="M22 247h62m30 0h62m30 0h62m30 0h62m30 0h62m30 0h62" stroke="#d6c69f" strokeWidth="3" strokeLinecap="round"/>
      {/* Maintenance building and open service bay */}
      <path d="M36 112l72-40 118 40v94H36z" fill="#d3dce1"/>
      <path d="m25 114 83-48 130 48-9 10-121-43-74 43z" fill="#93a8b6"/>
      <rect x="49" y="126" width="63" height="80" rx="3" fill="#243c50"/>
      <rect x="126" y="129" width="84" height="77" rx="3" fill="#243c50"/>
      <path d="M130 139h76m-76 10h76m-76 10h76m-76 10h76m-76 10h76m-76 10h76" stroke="#5e7889" strokeWidth="2"/>
      <rect x="83" y="93" width="49" height="19" rx="4" fill="#2f4b65"/>
      <g stroke="#f0f4f8" strokeWidth="2.6" fill="none" strokeLinecap="round" strokeLinejoin="round">
        <path d="M108 97a5 5 0 0 0-5 6l-4 4 2 2 4-4a5 5 0 0 0 6-5l-3 2-2-2z"/>
      </g>
      {/* Utility vehicle parked at the workshop */}
      <g transform="translate(63 166)">
        <path d="M0 21V9h12L21 0h37l13 13h21a7 7 0 0 1 7 7v8H0z" fill="#91aebf"/>
        <path d="m24 4-9 9h24V4zm20 0v9h21L56 4z" fill="#22394c"/>
        <circle cx="19" cy="28" r="8" fill="#182c3c"/><circle cx="19" cy="28" r="3.5" fill="#aebdc7"/>
        <circle cx="80" cy="28" r="8" fill="#182c3c"/><circle cx="80" cy="28" r="3.5" fill="#aebdc7"/>
      </g>
      {/* Fleet SUV on the road */}
      <g transform="translate(245 172)">
        <ellipse cx="92" cy="64" rx="92" ry="7" fill="#101d2a" opacity=".6"/>
        <path d="M3 47V29a10 10 0 0 1 9-10l29-4L57 0h63l31 20 26 7a9 9 0 0 1 7 9v15H3z" fill="#eef1f3"/>
        <path d="m61 5-17 15h35V5zm24 0v15h54L119 5z" fill="#37516a"/>
        <path d="M83 23v24M145 24v23M97 29h13m48 7h19" stroke="#93a5b3" strokeWidth="2" strokeLinecap="round"/>
        <path d="M10 40h9m151 2h10" stroke="#e5bc82" strokeWidth="4" strokeLinecap="round"/>
        <path d="M3 47h181v5H3z" fill="#70879a"/>
        <circle cx="38" cy="53" r="14" fill="#152736"/><circle cx="38" cy="53" r="6.5" fill="#b8c7cf"/>
        <circle cx="148" cy="53" r="14" fill="#152736"/><circle cx="148" cy="53" r="6.5" fill="#b8c7cf"/>
      </g>
      {/* Fuel station symbol and roadside trees */}
      <g transform="translate(480 131)">
        <rect width="36" height="66" rx="4" fill="#e1e7eb"/>
        <rect x="7" y="8" width="22" height="16" rx="2" fill="#35536b"/>
        <path d="M36 28h7v22a6 6 0 0 0 12 0V22l-7-7" fill="none" stroke="#e1e7eb" strokeWidth="4" strokeLinecap="round"/>
        <path d="M13 37h10m-5-5v10" stroke="#35536b" strokeWidth="3" strokeLinecap="round"/>
        <rect x="-5" y="62" width="46" height="5" rx="2" fill="#aebec8"/>
      </g>
      <path d="M265 116v52m-20-13 20-61 20 61zM540 104v64m-18-17 18-61 18 61z" fill="#41676b" stroke="#41676b" strokeWidth="3" strokeLinejoin="round"/>
    </svg>
  );
}
