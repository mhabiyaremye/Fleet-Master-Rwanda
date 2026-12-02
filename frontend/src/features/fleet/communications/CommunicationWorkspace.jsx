import {useEffect,useId,useState} from "react";
import Card from "../../../shared/components/Card.jsx";
import Button from "../../../shared/components/Button.jsx";
import Alert from "../../../shared/components/Alert.jsx";
import {apiFetch} from "../../../services/api.js";
import {readDriverDirectory,driverName} from "../drivers/driver-directory.js";
import {messageTopics,validateMessagePreview} from "./message-policy.js";
import "./communications.css";

function initial(channel,recipient=""){return {channel,recipient,topic:messageTopics[channel][0],subject:"",body:"",reference:""};}
export function MessageComposer({drivers=[],driverState="ready",fixedDriver=null,onRetry,busy=false}){
  const id=useId();
  const [draft,setDraft]=useState(()=>initial("driver",fixedDriver?.employee_id||""));
  const [preview,setPreview]=useState(null),[error,setError]=useState("");
  function change(field,value){setDraft(current=>({...current,[field]:value}));setPreview(null);setError("");}
  function channel(next){setDraft(initial(next));setPreview(null);setError("");}
  function review(event){event.preventDefault();const result=validateMessagePreview(draft,drivers);setPreview(result.ok?result.preview:null);setError(result.ok?"":result.message);}
  const ready=draft.channel==="finance"||driverState==="ready";
  return <Card className="fmr-message-composer" data-message-owner={fixedDriver?.employee_id}>
    <h3>Prepare message</h3>
    <Alert variant="info" title="Communication preview only">No message is transmitted or saved. Use sample text, not confidential documents or personal information. Changing channel discards the local draft.</Alert>
    {!fixedDriver&&<div className="fmr-message-channels" role="group" aria-label="Communication channel">{[["driver","Driver"],["finance","Finance"]].map(([value,label])=><Button key={value} variant={draft.channel===value?"primary":"secondary"} aria-pressed={draft.channel===value} disabled={busy} onClick={()=>channel(value)}>{label}</Button>)}</div>}
    {draft.channel==="driver"&&driverState==="loading"&&<p role="status">Loading approved drivers…</p>}
    {draft.channel==="driver"&&driverState==="error"&&<><Alert variant="error">Driver directory unavailable.</Alert><Button variant="secondary" onClick={onRetry} disabled={busy}>Retry drivers</Button></>}
    <form onSubmit={review}>
      <fieldset disabled={busy}>
        {draft.channel==="driver"?(fixedDriver?<p>Recipient: {driverName(fixedDriver)} ({fixedDriver.employee_id})</p>:<><label htmlFor={id+"-recipient"}>Recipient driver</label><select id={id+"-recipient"} className="fmr-message-recipient" required disabled={!ready} value={draft.recipient} onChange={e=>change("recipient",e.target.value)}><option value="">Select approved driver</option>{drivers.map(d=><option key={d.employee_id} value={d.employee_id}>{driverName(d)} ({d.employee_id})</option>)}</select></>):<p>Recipient role: Finance Manager. Individual account routing is not connected.</p>}
        <label htmlFor={id+"-topic"}>Topic</label><select id={id+"-topic"} value={draft.topic} onChange={e=>change("topic",e.target.value)}>{messageTopics[draft.channel].map(topic=><option key={topic}>{topic}</option>)}</select>
        <label htmlFor={id+"-reference"}>Related record reference (optional)</label><input id={id+"-reference"} maxLength={100} value={draft.reference} onChange={e=>change("reference",e.target.value)}/>
        <label htmlFor={id+"-subject"}>Subject</label><input id={id+"-subject"} required maxLength={120} value={draft.subject} onChange={e=>change("subject",e.target.value)}/>
        <label htmlFor={id+"-body"}>Message</label><textarea id={id+"-body"} required maxLength={2000} rows={5} value={draft.body} onChange={e=>change("body",e.target.value)}/>
        <Button type="submit" disabled={!ready||(draft.channel==="driver"&&!drivers.length)}>Preview message</Button>
      </fieldset>
    </form>
    {error&&<Alert variant="error">{error}</Alert>}
    {preview&&<section className="fmr-message-preview" aria-label="Local message preview"><h4>{preview.subject}</h4><p>{preview.topic} · {preview.recipient||"Finance Manager role"}</p>{preview.reference&&<p>Unverified reference: {preview.reference}</p>}<p className="fmr-message-body">{preview.body}</p><p role="status">Not sent or saved.</p></section>}
    <Button disabled variant="secondary">Send message unavailable</Button>
    <p>Messages do not grant financial approvals, change vehicle assignments or verify documents.</p>
  </Card>;
}
export default function CommunicationWorkspace({busy=false}){
  const [attempt,setAttempt]=useState(0),[result,setResult]=useState({state:"loading",drivers:[]});
  useEffect(()=>{
    const controller=new AbortController();let active=true;
    async function load(){try{const token=sessionStorage.getItem("token");if(!token)throw Error("Session unavailable");const response=await apiFetch("/vehicles/approved-employees",{headers:{Authorization:"Bearer "+token},signal:AbortSignal.any([controller.signal,AbortSignal.timeout(15000)])});const drivers=await readDriverDirectory(response);if(active)setResult({state:"ready",drivers});}catch{if(active)setResult({state:"error",drivers:[]});}}
    load();return()=>{active=false;controller.abort();};
  },[attempt]);
  function retry(){setResult({state:"loading",drivers:[]});setAttempt(v=>v+1);}
  return <section className="fmr-communication-workspace" aria-label="Communication centre">
    <header><h2>Communication centre</h2><p>Coordinate operational messages with drivers and financial enquiries with Finance.</p></header>
    <div className="fmr-message-metrics">{["Inbox","Sent messages","Awaiting reply"].map(label=><Card key={label}><h3>{label}</h3><p>Not connected</p></Card>)}</div>
    <MessageComposer drivers={result.drivers} driverState={result.state} onRetry={retry} busy={busy}/>
    <Card><h3>Conversation history</h3><p>Private message retrieval, replies and delivery status are not connected.</p></Card>
  </section>;
}
