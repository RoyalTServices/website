const documents=new WeakMap();
const dots=Array.from({length:8},(_,index)=>`<span class="loading-dot" style="--loading-dot:${index}"></span>`).join('');
const escape=value=>String(value).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export const loadingMarkup=(label='Loading…')=>`<span class="loading-inline" role="status"><span class="loading-spinner" aria-hidden="true">${dots}</span><span>${escape(label)}</span></span>`;

// One notification per document; overlapping requests keep it visible until all finish.
export function beginLoading(label='Loading…',owner=globalThis.document) {
  if(!owner?.body)return ()=>{};
  let state=documents.get(owner);
  if(!state){state={pending:new Map(),notice:null};documents.set(owner,state);}
  const token={};state.pending.set(token,label);
  if(!state.notice?.isConnected){
    state.notice=owner.createElement('div');state.notice.className='loading-notice';
    state.notice.setAttribute('role','status');state.notice.setAttribute('aria-live','polite');state.notice.setAttribute('aria-atomic','true');
    const spinner=owner.createElement('span');spinner.className='loading-spinner';spinner.setAttribute('aria-hidden','true');spinner.innerHTML=dots;
    const text=owner.createElement('span');text.className='loading-message';
    state.notice.append(spinner,text);
  }
  const host=owner.querySelector('dialog[open]')||owner.body;
  if(state.notice.parentNode!==host)host.append(state.notice);
  const render=()=>{const message=state.notice?.querySelector('.loading-message');if(message&&state.pending.size)message.textContent=[...state.pending.values()].at(-1);};
  render();
  const done=()=>{
    if(!state.pending.delete(token))return;
    if(!state.pending.size){state.notice?.remove();return;}
    render();
  };
  return done;
}
