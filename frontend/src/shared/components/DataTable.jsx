import {useState} from "react";
import Button from "./Button.jsx";
import "./DataTable.css";

// Native table semantics, bounded client-side rendering, no record mutations.
export default function DataTable({rows,columns,rowKey,label,pageSize=15}){
 const [requested,setRequested]=useState(0);
 const pages=Math.max(1,Math.ceil(rows.length/pageSize));
 const page=Math.min(requested,pages-1);
 const start=page*pageSize;
 return <div className="fmr-data-table">
   <div className="fmr-data-table__scroll" tabIndex={0} role="region" aria-label={label+" table (scroll horizontally if needed)"}>
     <table aria-label={label}><thead><tr>{columns.map(c=><th key={c.id} scope="col">{c.label}</th>)}</tr></thead>
       <tbody>{rows.slice(start,start+pageSize).map(row=><tr key={rowKey(row)}>{columns.map(c=><td key={c.id}>{c.render(row)}</td>)}</tr>)}</tbody>
     </table>
   </div>
   <div className="fmr-data-table__footer">
     <span role="status">{rows.length?start+1:0}–{Math.min(start+pageSize,rows.length)} of {rows.length} records</span>
     <div className="fmr-data-table__pages"><Button variant="secondary" size="sm" disabled={page===0} onClick={()=>setRequested(page-1)}>Previous</Button><span>Page {page+1} of {pages}</span><Button variant="secondary" size="sm" disabled={page+1>=pages} onClick={()=>setRequested(page+1)}>Next</Button></div>
   </div>
 </div>;
}
