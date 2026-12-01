import FormField from "./FormField.jsx";

/** Native select; callers supply option and optgroup children. */
export default function Select(props) {
  return <FormField {...props} as="select" />;
}
