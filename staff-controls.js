// Keep native form values while presenting shared, themed popup controls.
export function installStaffControls(root){
  const doc=root.ownerDocument,win=doc.defaultView;let active=null,sequence=0;
  const close=(focus=false)=>{if(!active)return;const {panel,button}=active;active=null;if(panel.hidePopover&&panel.matches(':popover-open'))panel.hidePopover();panel.remove();button.setAttribute('aria-expanded','false');if(focus)button.focus();};
  const open=(button,build)=>{
    if(active?.button===button){close();return;}close();
    const panel=doc.createElement('div');panel.className='staff-popup';panel.id='staff-popup-'+(++sequence);panel.setAttribute('popover','manual');panel.addEventListener('click',event=>event.preventDefault());
    button.setAttribute('aria-controls',panel.id);button.setAttribute('aria-expanded','true');button.parentElement.append(panel);active={panel,button};build(panel);
    if(panel.showPopover)panel.showPopover();
    const place=()=>{const rect=button.getBoundingClientRect(),width=Math.min(320,win.innerWidth-24),below=win.innerHeight-rect.bottom-18,above=rect.top-18;
      panel.style.width=width+'px';panel.style.left=Math.max(12,Math.min(rect.left,win.innerWidth-width-12))+'px';
      const down=below>=Math.min(360,above);panel.style.maxHeight=Math.max(60,Math.min(360,down?below:above))+'px';
      const height=panel.getBoundingClientRect().height||330;panel.style.top=(down?rect.bottom+6:Math.max(12,rect.top-height-6))+'px';};active.place=place;place();
  };
  const labelFor=field=>field.getAttribute('aria-label')||field.closest('label')?.firstChild?.textContent.trim()||field.name;
  const wrap=field=>{const label=labelFor(field);const wrapper=doc.createElement('span');wrapper.className='staff-control';field.before(wrapper);wrapper.append(field);field.classList.add('staff-native-control');field.tabIndex=-1;field.setAttribute('aria-hidden','true');const button=doc.createElement('button');button.type='button';button.className='staff-control-button';button.setAttribute('aria-label',labelFor(field));button.setAttribute('aria-expanded','false');wrapper.append(button);field.addEventListener('invalid',()=>button.focus());return button;};
  function enhanceSelect(field){
    const button=wrap(field);button.setAttribute('role','combobox');button.setAttribute('aria-haspopup','listbox');
    const sync=()=>{button.textContent=field.selectedOptions[0]?.textContent||'Select';button.disabled=field.disabled;};sync();field.addEventListener('change',sync);
    const show=()=>open(button,panel=>{panel.setAttribute('role','listbox');panel.setAttribute('aria-label',button.getAttribute('aria-label'));
      for(const option of field.options){const item=doc.createElement('button');item.type='button';item.className='staff-option';item.textContent=option.textContent;item.disabled=option.disabled;item.setAttribute('role','option');item.setAttribute('aria-selected',String(option.selected));item.addEventListener('click',()=>{field.value=option.value;field.dispatchEvent(new win.Event('change',{bubbles:true}));sync();close(true);});panel.append(item);}
      (panel.querySelector('[aria-selected="true"]')||panel.querySelector('button'))?.focus();
    });button.addEventListener('click',event=>{event.preventDefault();show();});button.addEventListener('keydown',event=>{if(['ArrowDown','ArrowUp'].includes(event.key)){event.preventDefault();if(active?.button!==button)show();}});
    new win.MutationObserver(sync).observe(field,{attributes:true,childList:true,subtree:true});
  }
  function enhanceDate(field){
    const button=wrap(field);button.classList.add('staff-date-button');button.setAttribute('aria-haspopup','dialog');
    const sync=()=>{button.textContent=field.value?new Date(field.value+'T12:00:00').toLocaleDateString('en-IN',{day:'2-digit',month:'short',year:'numeric'}):'Select date';};sync();field.addEventListener('change',sync);
    button.addEventListener('click',event=>{event.preventDefault();open(button,panel=>{
      panel.classList.add('staff-calendar');panel.setAttribute('role','dialog');panel.setAttribute('aria-label',button.getAttribute('aria-label')+' calendar');let month=new Date((field.value||new Date().toLocaleDateString('en-CA'))+'T12:00:00');month.setDate(1);
      const choose=value=>{field.value=value;field.dispatchEvent(new win.Event('input',{bubbles:true}));field.dispatchEvent(new win.Event('change',{bubbles:true}));sync();close(true);};
      const render=()=>{panel.replaceChildren();const head=doc.createElement('div');head.className='calendar-heading';
        for(const [text,label,delta] of [['‹','Previous month',-1],[month.toLocaleDateString('en-IN',{month:'long',year:'numeric'}),'',0],['›','Next month',1]]){const el=doc.createElement(delta?'button':'strong');el.textContent=text;if(delta){el.type='button';el.setAttribute('aria-label',label);el.addEventListener('click',()=>{month.setMonth(month.getMonth()+delta);render();panel.querySelector('[aria-label="'+label+'"]')?.focus();});}head.append(el);}panel.append(head);
        const grid=doc.createElement('div');grid.className='calendar-grid';for(const name of ['Su','Mo','Tu','We','Th','Fr','Sa']){const day=doc.createElement('span');day.textContent=name;grid.append(day);}for(let i=0;i<month.getDay();i++)grid.append(doc.createElement('span'));
        const today=new Date().toLocaleDateString('en-CA');for(let i=1;i<=new Date(month.getFullYear(),month.getMonth()+1,0).getDate();i++){const value=month.getFullYear()+'-'+String(month.getMonth()+1).padStart(2,'0')+'-'+String(i).padStart(2,'0'),day=doc.createElement('button');day.type='button';day.textContent=i;day.setAttribute('aria-label',value);day.setAttribute('aria-pressed',String(value===field.value));if(value===today)day.className='calendar-today';day.disabled=!!(field.min&&value<field.min||field.max&&value>field.max);day.addEventListener('click',()=>choose(value));grid.append(day);}panel.append(grid);
        const actions=doc.createElement('div');actions.className='calendar-actions';for(const [label,value] of [['Clear',''],['Today',today]]){const action=doc.createElement('button');action.type='button';action.textContent=label;action.addEventListener('click',()=>choose(value));actions.append(action);}panel.append(actions);
      };render();
    });});
  }
  const scan=()=>{if(active&&!active.button.isConnected)close();root.querySelectorAll('select:not(.staff-native-control)').forEach(enhanceSelect);root.querySelectorAll('#profit-filter input[type=date]:not(.staff-native-control), #record-dialog input[type=date]:not(.staff-native-control)').forEach(enhanceDate);};
  doc.addEventListener('click',event=>{if(active&&!active.panel.contains(event.target)&&!active.button.contains(event.target))close();});
  doc.addEventListener('keydown',event=>{if(!active)return;if(event.key==='Escape'){event.preventDefault();event.stopPropagation();close(true);}else if(active.panel.getAttribute('role')==='listbox'&&['ArrowDown','ArrowUp','Home','End'].includes(event.key)){event.preventDefault();const items=[...active.panel.querySelectorAll('button:not(:disabled)')],index=items.indexOf(doc.activeElement),next=event.key==='Home'?0:event.key==='End'?items.length-1:(index+(event.key==='ArrowDown'?1:-1)+items.length)%items.length;items[next]?.focus();}},true);
  win.addEventListener('resize',()=>active?.place());doc.addEventListener('scroll',event=>{if(active&&!active.panel.contains(event.target))active.place();},true);
  new win.MutationObserver(scan).observe(root,{childList:true,subtree:true});scan();
}
