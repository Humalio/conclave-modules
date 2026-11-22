export default function install(mount) {
  const { api } = mount;
  const { $, $$, dt, esc, fbSheet, closeSheet, ic, none, openSheet, overline, plural, row, run, routeOf } = mount.components;
  const base = (project) => '/projects/' + encodeURIComponent(project) + '/meeting-brief';
  const address = (project, record) => routeOf('meeting', project + '|' + record);
  const localDay = (at) => new Intl.DateTimeFormat(undefined,{weekday:'short',day:'numeric',month:'short'}).format(at);
  const kindNames = { paper:'Papers',claim:'Claims',finding:'Findings',hypothesis:'Hypotheses',done:'Tasks done',open:'Open tasks',milestone:'Milestones' };
  const stateName = { suggested:'Suggested',confirmed:'Confirmed',dismissed:'Dismissed' };
  const typeName = { overlap:'Overlap',complement:'Complement',tension:'Tension' };
  const shape = {overlap:'∩',complement:'→',tension:'⋔'};
  const open = (project, record) => mount.open('meeting',project + '|' + record);

  async function start(project, anchor) {
    const options = await api(base(project)+'/options');
    if (!options.coordinator || options.people.length < 2) {
      openSheet({title:'Meeting brief',anchor,html:'<div class="sheet-form">'+none('info','The project needs two people and a coordinator.')+'</div>'});
      return;
    }
    const now = new Date();
    now.setMinutes(now.getMinutes()-now.getTimezoneOffset());
    fbSheet({ title:'Meeting brief', anchor, label:'Create',
      fields: `<fieldset class="meeting-people"><legend class="vlabel">People</legend>${options.people.map((person) => `<label class="chk-row"><input type="checkbox" name="meetingPerson" value="${esc(person.id)}"${options.organizer===person.id?' checked disabled':''}><span>${esc(person.name)}</span></label>`).join("")}</fieldset>
        <label class="fld"><span class="vlabel">Date and time</span><input class="inp" name="meetingAt" type="datetime-local" value="${esc(now.toISOString().slice(0,16))}" required></label>
        <label class="fld"><span class="vlabel">Days to look back</span><input class="inp" name="meetingLookback" type="number" min="1" max="365" value="30" required></label>
        <p class="meta">Coordinator · ${esc(options.coordinator.label)}</p>`,
      onGo: async (sheet) => {
        const people = $$('[name="meetingPerson"]:checked',sheet).map((b)=>b.value);
        if(people.length<2) return 'Choose at least two participants.';
        const at = $('[name="meetingAt"]',sheet), lookback = $('[name="meetingLookback"]',sheet);
        if(!at.reportValidity() || !lookback.reportValidity()) return 'Choose the date and period.';
        const r = await api(base(project),'POST',{people,meeting_at:new Date(at.value).getTime(),lookback_days:Number(lookback.value),coordinator:options.coordinator.id});
        closeSheet();
        open(project,r.id);
      }
    });
  }

  function previous(project, meetings, anchor) {
    openSheet({title:'Past meetings',anchor,scroll:true,html:`<div class="sheet-form">${meetings.map((m)=>row({title:localDay(m.meeting_at),meta:m.people.join(', '),attrs: {'data-open-meeting':m.id},chev:true})).join('')}</div>`})
      .addEventListener('click',(event)=> {
        const item = event.target.closest('[data-open-meeting]');
        if(item){closeSheet();open(project,item.dataset.openMeeting);}
      });
  }

  mount.addProjectMenuItem(async ({project}) => {
    if(project.ecosystem) return [];
    const {meetings} = await api(base(project.id));
    const past = meetings.filter((m)=>m.meeting_at<Date.now() || m.status==='held');
    return [
      ...(mount.me().role==='admin'?[{label:'Meeting brief',icon:'note',fn:(anchor)=>run(()=>start(project.id,anchor))}]:[]),
      ...(past.length?[{label:'Past meetings · '+past.length,icon:'clock',fn:(anchor)=>previous(project.id,past,anchor)}]:[]),
    ];
  });
  mount.addProjectOverviewLine(async ({project})=>{
    if(project.ecosystem) return null;
    const {meetings,next} = await api(base(project.id));
    const m = meetings.find((meeting)=>meeting.id===next);
    return m ? {label:'Next meeting · '+m.people.join(' and '), detail:localDay(m.meeting_at)+' · Open board',href:address(project.id,m.id)} : null;
  });

  function itemLink(project, item) {
    if(!item) return '';
    if(item.kind==='task') {
      if(mount.me().role!=='admin') return '';
      return routeOf('task',item.team_id+'|'+item.id);
    }
    return mount.me().role==='admin' ? routeOf('bp',project+'|'+item.key)
      : '#m/p/'+encodeURIComponent(project)+'/item/'+encodeURIComponent(item.key);
  }
  const workRow = (project,item) => row({title:item.title,meta:item.key || item.status || '',href:itemLink(project,item),chev:!!itemLink(project,item)});
  const workGroup = (items,kind) => items.filter((item)=>kind==='done'?item.kind==='task'&&item.status==='done'
    : kind==='open'?item.kind==='task'&&item.status!=='done':item.kind===kind);
  function person(project, who, items) {
    const own=items.filter((item)=>item.owner_id===who.id);
    const focus=own.find((item)=>item.status!=='done'&&item.status!=='reached');
    const groups=Object.entries(kindNames).map(([kind,label])=>{
      const found=workGroup(own,kind);
      return `<details class="meeting-detail"><summary>${esc(label)} · ${found.length}</summary>${found.map((item)=>workRow(project,item)).join('')}</details>`;
    }).join('');
    return `<article class="meeting-person">${overline(who.name)}${focus?`<p class="meta">${esc(focus.title)}</p>`:''}${groups}</article>`;
  }
  function pair(project, pair, items) {
    const a=items.get(pair.item_a), b=items.get(pair.item_b);
    if(!a || !b) return '';
    const cue = pair.direction==='b_to_a'?'←':shape[pair.relation];
    return `<details class="meeting-detail meeting-pair"><summary><span>${esc(a.title)}</span><span class="meeting-relation"><span aria-hidden="true">${cue}</span> ${esc(typeName[pair.relation])}</span><span>${esc(b.title)}</span><span class="meta">${esc(stateName[pair.state])}</span></summary>
      <p>${esc(pair.sentence)}</p>${workRow(project,a)}${workRow(project,b)}
      ${pair.reviewed_by?`<p class="meta">${esc(pair.reviewed_by)} · ${esc(dt(pair.reviewed_at))}</p>`:''}
      ${pair.state==='dismissed'?'':`<div class="meeting-edit meeting-actions">
        <button type="button" class="btn sm" data-meeting-pair="${esc(pair.id)}|confirm">Confirm</button>
        <button type="button" class="btn sm" data-meeting-pair="${esc(pair.id)}|change">Change type</button>
        <button type="button" class="btn sm" data-meeting-pair="${esc(pair.id)}|dismiss">Dismiss</button>
      </div>`}</details>`;
  }
  function step(project, meeting, step, review) {
    const subtitle=[step.owner_name, step.target_at && localDay(step.target_at),stateName[step.state],step.task_status?.replaceAll('_',' ')].filter(Boolean).join(' · ');
    const href=step.task_id&&mount.me().role==='admin'&&meeting.team_id?routeOf('task',meeting.team_id+'|'+step.task_id):'';
    return row({title:step.title,meta:subtitle,href,trail:review&&step.state==='suggested'
      ? `<span class="meeting-edit meeting-actions">${mount.me().role==='admin'?`<button type="button" class="btn sm" data-meeting-step="${esc(step.id)}|confirm">Confirm</button>`:''}<button type="button" class="btn sm" data-meeting-step="${esc(step.id)}|dismiss">Dismiss</button></span>` : '',chev:!!href});
  }

  async function shareSources(endpoint,anchor) {
    const {items}=await api(endpoint+'/shared');
    if(!items.length) return;
    fbSheet({
      title:'Share evidence',anchor,label:'Save',
      fields:`<fieldset class="meeting-people"><legend class="vlabel">Visible to meeting participants</legend>${items.map((item,index)=>
        `<label class="chk-row"><input type="checkbox" value="${index}" name="meetingShare"${item.on?' checked':''}><span>${esc(item.title)}</span></label>`).join('')}</fieldset>`,
      onGo:async(sheet)=>{
        const checked=new Set($$('[name=meetingShare]:checked',sheet).map((input)=>Number(input.value)));
        for(const [index,item] of items.entries()){
          const on=checked.has(index);
          if(on!==item.on) await api(endpoint+'/shared','PUT',{item:item.id,kind:item.kind,on});
        }
        mount.redraw();
      },
    });
  }
  async function render(arg) {
    const [project,meeting]=arg.split('|');
    const endpoint=base(project)+'/'+encodeURIComponent(meeting);
    const result=await api(endpoint);
    const {items,people,previous,connections,steps}=result, byId=new Map(items.map((item)=>[item.id,item]));
    const paired=new Set(connections.flatMap((c)=>c.state==='dismissed'?[]:[c.item_a,c.item_b]));
    const unpaired=items.filter((item)=>!paired.has(item.id));
    const refresh=()=>mount.redraw();
    return {
      t:'Meeting brief', dbar:{title:'Meeting brief'},
      b:`<div class="meeting-board" data-meeting-board>
        <section class="pcard meeting-heading">${overline(localDay(result.meeting.meeting_at))}
          <p>${esc(people.map((person)=>person.name).join(' · '))}</p>
          <button type="button" class="btn sm" data-meeting-present aria-pressed="false">Present</button>
        </section>
        ${previous?`<section class="pcard">${overline('Previous meeting · '+localDay(previous.meeting_at))}
          ${previous.steps.map((entry)=>step(project,{},entry,false)).join('')||none('check','No confirmed steps')}
          <a class="btn sm" href="${esc(address(project,previous.id))}">Open previous meeting</a></section>`:''}
        <section class="pcard" aria-label="Where we are">${overline('Where we are')}${result.can_share?'<button class="btn sm meeting-edit" type="button" data-meeting-share>Share evidence</button>':''}<div class="meeting-columns">${people.map((who)=>person(project,who,items)).join('')}</div></section>
        <section class="pcard" aria-label="How our work connects">${overline('How our work connects')}
          ${connections.map((connection)=>pair(project,connection,byId)).join('') || none('graph','No connections suggested yet')}
          <details class="meeting-detail"><summary>Unpaired work · ${unpaired.length}</summary>${unpaired.map((item)=>workRow(project,item)).join('')}</details>
        </section>
        <section class="pcard" aria-label="How we move forward">${overline('How we move forward')}
          ${steps.map((entry)=>step(project,result.meeting,entry,true)).join('')||none('check','No joint steps suggested yet')}
        </section>
        <section class="pcard meeting-edit" aria-label="Meeting chat">${overline('Chat')}
          <div class="meeting-chat" data-meeting-chat aria-live="polite"></div>
          <form class="meeting-message" data-meeting-message>
            <label class="fld"><span class="vlabel">Message</span><textarea class="inp" name="meetingText" required maxlength="4000" placeholder="Mention @coordinator to ask for help"></textarea></label>
            <div class="meeting-actions"><button type="submit" class="btn pri">Send</button><button type="button" class="btn" data-meeting-reload>Refresh chat</button></div>
          </form>
        </section>
      </div>`,
      after() {
        const root = $('[data-meeting-board]');
        const chat = $('[data-meeting-chat]',root);
        const shareButton = $('[data-meeting-share]',root);
        if(shareButton) shareButton.onclick=(event)=>run(()=>shareSources(endpoint,event.currentTarget));
        let cursor = 0;
        const chatRead = async ()=>{
          const {messages}=await api(endpoint+'/chat?after='+cursor);
          if(!root.isConnected) return;
          // The timer, Send and Refresh can read the same cursor at once: only messages not yet shown are added.
          const fresh=messages.filter((m)=>m.seq>cursor);
          if(!cursor && !messages.length) chat.innerHTML=none('chat','No messages yet');
          if(fresh.length) {
            if(!cursor) chat.replaceChildren();
            chat.insertAdjacentHTML('beforeend',fresh.map((m)=>`<article class="meeting-chat-row"><b>${esc(m.sender)}</b><span class="meta">${esc(dt(m.created_at))}</span><p>${esc(m.body)}</p></article>`).join(''));
            cursor=fresh.at(-1).seq;
            if(messages.length===100) await chatRead();
          }
        };
        run(chatRead);
        const timer=setInterval(()=>{if(!root.isConnected) clearInterval(timer); else if(!document.hidden) chatRead().catch(()=>{});},7000);
        $('[data-meeting-reload]',root).onclick=()=>run(chatRead);
        $('[data-meeting-present]',root).onclick=(e)=>{
          const on=root.classList.toggle('meeting-present');
          e.currentTarget.textContent=on?'Exit present':'Present';
          e.currentTarget.setAttribute('aria-pressed',String(on));
        };
        $('[data-meeting-message]',root).onsubmit=(e)=>{
          e.preventDefault();
          const form=e.currentTarget,input=form.elements.meetingText, text=input.value.trim(), submit=form.querySelector('[type=submit]');
          if(!text||submit.disabled) return;
          run(async ()=>{
            submit.disabled=true;
            try {await api(endpoint+'/chat','POST',{text,client_id:Array.from(crypto.getRandomValues(new Uint8Array(16)),(byte)=>byte.toString(16).padStart(2,'0')).join('')});input.value='';await chatRead();}
            finally{submit.disabled=false;}
          });
        };
        $$('[data-meeting-pair]',root).forEach((button)=>button.onclick=()=>{
          const [id,action]=button.dataset.meetingPair.split('|');
          const save=(value)=>api(endpoint+'/connections/'+encodeURIComponent(id),'PUT',value);
          if(action!=='change') return run(async()=>{await save({action});refresh();});
          const old=connections.find((item)=>item.id===id);
          fbSheet({title:'Change the connection type',anchor:button,label:'Save',
            fields:`<label class="fld"><span class="vlabel">Type</span><select class="sel" name="relation">${Object.entries(typeName).map(([key,word])=>`<option value="${key}"${key===old.relation?' selected':''}>${word}</option>`).join('')}</select></label>
              <label class="fld"><span class="vlabel">Direction for a complement</span><select class="sel" name="direction"><option value="a_to_b">First source → second</option><option value="b_to_a"${old.direction==='b_to_a'?' selected':''}>Second source → first</option></select></label>`,
            onGo:async(sheet)=>{
              const relation=$('[name=relation]',sheet).value;
              await save({action,relation,...(relation==='complement'?{direction:$('[name=direction]',sheet).value}:{})});
              closeSheet();refresh();
            }});
        });
        $$('[data-meeting-step]',root).forEach((button)=>button.onclick=()=>{
          const [id,action]=button.dataset.meetingStep.split('|');
          const proposal=steps.find((step)=>step.id===id);
          fbSheet({title:action==='confirm'?'Confirm joint step':'Dismiss joint step',anchor:button,label:action==='confirm'?'Confirm':'Dismiss',
            fields:`<p>${esc(proposal.title)}</p>${action==='confirm'?`<p class="meta">Creates a task${proposal.target_at?' and milestone':''}.</p>`:''}`,
            onGo:async()=>{await api(endpoint+'/steps/'+encodeURIComponent(id),'PUT',{action});closeSheet();refresh();}});
        });
      },
    };
  }
  mount.registerScreen('meeting',render,{label:'Meeting brief',projectRoute:'meeting',headerRow:true,noSection:true,
    valid:(arg)=>{const [project,meeting,...other]=arg.split('|');return mount.isId(project)&&mount.isId(meeting)&&!other.length;},
    parent:(arg)=>['blueprint',String(arg).split('|')[0]]});
}
