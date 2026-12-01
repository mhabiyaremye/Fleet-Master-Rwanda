import FormField from "./FormField.jsx";

export default function Textarea({ rows = 4, ...props }) {
  return <FormField {...props} as="textarea" rows={rows} />;
}
