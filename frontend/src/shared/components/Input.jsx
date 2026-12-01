import FormField from "./FormField.jsx";

/** Text-like native inputs; checkbox and radio groups use separate patterns. */
export default function Input({ type = "text", ...props }) {
  return <FormField {...props} as="input" type={type} />;
}
