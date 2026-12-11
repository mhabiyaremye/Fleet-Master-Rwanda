import {useState} from "react";
import Button from "./Button.jsx";
import "./DataTable.css";

// Read-oriented registers reflow into labeled records at narrow content widths.
// Editable comparison tables retain native scroll behavior. One DOM and one action
// per record in both presentations, with explicit table roles for CSS reflow.
export default function DataTable({rows,columns,rowKey,label,pageSize=15,layout="table",serverPage=false}){
 const [requested,setRequested]=useState(0);
 const pages=Math.max(1,Math.ceil(rows.length/pageSize));
 const page=Math.min(requested,pages-1);
 const start=page*pageSize;
 const records=layout==="records";
 return <div className={records?"fmr-data-table fmr-data-table--records":"fmr-data-table"} data-density={records?(columns.length>5?"wide":"standard"):undefined}>
   <div className="fmr-data-table__scroll" tabIndex={0} role="region" aria-label={label+(records?" register":" table (scroll horizontally if needed)")}>
     <table aria-label={label} role={records?"table":undefined}><thead role={records?"rowgroup":undefined}><tr role={records?"row":undefined}>{columns.map(c=><th key={c.id} scope="col" role={records?"columnheader":undefined} data-column={records?c.id:undefined}>{c.label}</th>)}</tr></thead>
       <tbody role={records?"rowgroup":undefined}>{rows.slice(start,start+pageSize).map(row=><tr key={rowKey(row)} role={records?"row":undefined}>{columns.map((c,i)=><td key={c.id} role={records?"cell":undefined} data-column={records?c.id:undefined} data-primary={records&&i===0?"true":undefined}>{records?<><span className="fmr-data-table__field-label" aria-hidden="true">{c.label}</span><div className="fmr-data-table__field-value">{c.render(row)}</div></>:c.render(row)}</td>)}</tr>)}</tbody>
     </table>
   </div>
   {!serverPage&&<div className="fmr-data-table__footer">
     <span role="status">{rows.length?start+1:0}–{Math.min(start+pageSize,rows.length)} of {rows.length} records</span>
     <div className="fmr-data-table__pages"><Button variant="secondary" size="sm" disabled={page===0} onClick={()=>setRequested(page-1)}>Previous</Button><span>Page {page+1} of {pages}</span><Button variant="secondary" size="sm" disabled={page+1>=pages} onClick={()=>setRequested(page+1)}>Next</Button></div>
   </div>}
 </div>;
}
