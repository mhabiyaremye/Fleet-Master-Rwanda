import Card from "./Card.jsx";
import Button from "./Button.jsx";
import Icon from "./Icon.jsx";
import "./WorkspaceActions.css";

// Navigation only: descriptions do not imply that operational records are connected.
export default function WorkspaceActions({title,items,onNavigate}){
 return <Card><h3>{title}</h3><ul className="fmr-workspace-actions">{items.map(item=><li key={item.id}><Icon name={item.icon}/><div><strong>{item.label}</strong><p>{item.description}</p></div><Button variant="secondary" size="sm" onClick={()=>onNavigate(item.id)} aria-label={"Open "+item.label}>Open</Button></li>)}</ul></Card>;
}
