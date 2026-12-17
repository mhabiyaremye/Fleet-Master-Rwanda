import Card from "./Card.jsx";

/** Present a server-supplied metric; callers own validation and navigation. */
export default function StatCard({ title, value, valueAttributes = {}, action }) {
  return (
    <Card className="fmr-tenant-record">
      <div className="tw:flex tw:min-w-0 tw:flex-col tw:gap-3">
        <h3>{title}</h3>
        <p {...valueAttributes}
          className="tw:m-0 tw:break-words tw:text-3xl tw:font-semibold tw:tabular-nums tw:text-fmr-heading">
          {value}
        </p>
        {action && <div className="tw:mt-auto">{action}</div>}
      </div>
    </Card>
  );
}
