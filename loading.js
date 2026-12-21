const documents=new WeakMap();
const escape=value=>String(value).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export const loadingMarkup=(label='Loading…')=>`<span class="loading-inline" role="status"><span class="loading-spinner" aria-hidden="true"></span><span>${escape(label)}</span></span>`;

// One notification per document; overlapping requests keep it visible until all finish.
export function beginLoading(label='Loading…',owner=globalThis.document) {
  if(!owner?.body){const done=()=>{};done.progress=()=>{};return done;}
  let state=documents.get(owner);
  if(!state){state={pending:new Map(),notice:null};documents.set(owner,state);}
  const token={};state.pending.set(token,{label,progress:0});
  if(!state.notice?.isConnected){
    state.notice=owner.createElement('div');state.notice.className='loading-notice';
    state.notice.setAttribute('role','status');state.notice.setAttribute('aria-live','polite');state.notice.setAttribute('aria-atomic','true');
    const spinner=owner.createElement('span');spinner.className='loading-spinner';spinner.setAttribute('aria-hidden','true');
    const text=owner.createElement('span');text.className='loading-message';
    const progress=owner.createElement('span');progress.className='loading-progress';progress.setAttribute('role','progressbar');progress.setAttribute('aria-label','Loading steps');progress.setAttribute('aria-valuemin','0');progress.setAttribute('aria-valuemax','100');state.notice.append(spinner,text,progress);
  }
  const host=owner.querySelector('dialog[open]')||owner.body;
  if(state.notice.parentNode!==host)host.append(state.notice);
  const render=()=>{
    const values=[...state.pending.values()];if(!values.length)return;
    const message=state.notice?.querySelector('.loading-message'),progress=state.notice?.querySelector('.loading-progress');
    if(message)message.textContent=values.at(-1).label;
    const percentage=Math.round(values.reduce((sum,item)=>sum+item.progress,0)/values.length);
    if(progress){progress.textContent=percentage+'%';progress.setAttribute('aria-valuenow',String(percentage));}
  };
  render();
  const done=()=>{
    if(!state.pending.delete(token))return;
    if(!state.pending.size){state.notice?.remove();return;}
    render();
  };
  // Percentages track completed request steps, never elapsed-time estimates.
  done.progress=value=>{const item=state.pending.get(token);if(item&&Number.isFinite(value)){item.progress=Math.max(item.progress,Math.min(100,Math.max(0,value)));render();}};
  return done;
}
