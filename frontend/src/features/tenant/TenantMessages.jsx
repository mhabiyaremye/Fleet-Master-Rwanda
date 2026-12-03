import {useEffect,useRef,useState} from "react";
import Card from "../../shared/components/Card.jsx";
import Button from "../../shared/components/Button.jsx";
import Alert from "../../shared/components/Alert.jsx";
export default function TenantMessages({profile,call}){
 const [box,setBox]=useState("inbox"),[cursor,setCursor]=useState("0"),[data,setData]=useState(null),[revision,setRevision]=useState(0),[busy,setBusy]=useState(false),[error,setError]=useState(""),[notice,setNotice]=useState(""),[draft,setDraft]=useState({recipient_membership_id:"",subject:"",body:""});
 const pending=useRef(null),locked=useRef(false);
 useEffect(()=>{
  let active=true;const controller=new AbortController(),signal=AbortSignal.any([controller.signal,AbortSignal.timeout(15000)]);
  async function load(){try{const [messages,contacts]=await Promise.all([call("/messages?box="+box+"&after="+cursor+"&limit=25",{signal}),call("/message-contacts?limit=100",{signal})]);if(active)setData({...messages,...{contacts:contacts.contacts,contactsTruncated:contacts.nextCursor!==null}});}catch(e){if(active)setError(e.message);}}
  load();return()=>{active=false;controller.abort();};
 },[box,call,cursor,revision]);
 function refresh(){setData(null);setError("");setRevision(x=>x+1);}
 function select(next,after="0"){if(locked.current)return;setBox(next);setCursor(after);refresh();}
 function change(key,value){pending.current=null;setDraft(d=>({...d,[key]:value}));}
 async function run(work){if(locked.current)return;locked.current=true;setBusy(true);setError("");setNotice("");try{await work();setNotice("Operation recorded.");refresh();}catch(e){setError(e.message+" Refresh before retrying.");}finally{locked.current=false;setBusy(false);}}
 function send(e){e.preventDefault();run(async()=>{if(!pending.current)pending.current=crypto.randomUUID();await call("/messages",{method:"POST",body:{...draft,client_request_id:pending.current}});pending.current=null;setDraft({recipient_membership_id:"",subject:"",body:""});setCursor("0");setBox("sent");});}
 function reply(m){pending.current=null;setDraft({recipient_membership_id:m.sender_membership_id,subject:("Re: "+m.subject).slice(0,160),body:""});}
 const name=id=>{if(id===profile.membershipId)return "You";const c=data?.contacts.find(x=>x.membership_id===id);return c?([c.firstname,c.lastname].filter(Boolean).join(" ")||c.employee_id)+" · "+c.role:"Membership "+id;};
 return <section aria-label="Internal correspondence"><Alert variant="info">Private internal messages between approved Fleet, Driver and Finance members. Not an emergency channel or a substitute for formal financial approval. No email, attachments or push notifications.</Alert>
 {error&&<Alert variant="error">{error}</Alert>}{notice&&<Alert variant="success">{notice}</Alert>}
 <Card><h3>Compose message</h3><form className="fmr-driver-form" onSubmit={send}><fieldset disabled={busy||!data}>
 <label>Recipient<select required value={draft.recipient_membership_id} onChange={e=>change("recipient_membership_id",e.target.value)}><option value="">Choose recipient</option>{data?.contacts.map(c=><option key={c.membership_id} value={c.membership_id}>{name(c.membership_id)}</option>)}</select></label>
 {data?.contactsTruncated&&<p>First 100 eligible contacts shown.</p>}
 <label>Subject<input required maxLength={160} value={draft.subject} onChange={e=>change("subject",e.target.value)}/></label>
 <label>Message<textarea required maxLength={4000} rows={5} value={draft.body} onChange={e=>change("body",e.target.value)}/></label>
 <Button type="submit">Send internal message</Button></fieldset></form></Card>
 <Card><h3>{box==="inbox"?"Inbox":"Sent messages"}</h3><div className="fmr-document-actions"><Button disabled={busy} aria-pressed={box==="inbox"} onClick={()=>select("inbox")}>Inbox</Button><Button disabled={busy} aria-pressed={box==="sent"} onClick={()=>select("sent")}>Sent</Button><Button disabled={busy} variant="secondary" onClick={refresh}>Refresh messages</Button></div>
 {!data&&!error&&<p role="status">Loading messages…</p>}{data&&!data.messages.length&&<p>No messages returned.</p>}
 {data?.messages.map(m=><Card key={m.message_id}><h4>{m.subject}</h4><p>{box==="inbox"?"From "+name(m.sender_membership_id):"To "+name(m.recipient_membership_id)} · {new Date(m.sent_at).toLocaleString("en-RW",{timeZone:"Africa/Kigali"})}</p><p style={{whiteSpace:"pre-wrap",overflowWrap:"anywhere"}}>{m.body}</p><p>{m.read_at?"Acknowledged":"Not acknowledged"}</p>
 {box==="inbox"&&!m.read_at&&<Button disabled={busy} onClick={()=>run(()=>call("/messages/"+m.message_id+"/read",{method:"POST",body:{}}))}>Mark as read</Button>}
 {box==="inbox"&&data.contacts.some(c=>c.membership_id===m.sender_membership_id)&&<Button variant="secondary" disabled={busy} onClick={()=>reply(m)}>Reply</Button>}</Card>)}
 {data?.nextCursor&&<Button disabled={busy} onClick={()=>select(box,data.nextCursor)}>Older messages</Button>}{cursor!=="0"&&<Button disabled={busy} onClick={()=>select(box)}>Newest messages</Button>}</Card></section>;
}
