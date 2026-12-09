export default function install(mount) {
  const { api } = mount;
  const { $, $$, dt, esc, fbSheet, closeSheet, ic, none, openSheet, overline, row, run, routeOf } = mount.components;
  const base = (project) => '/projects/' + encodeURIComponent(project) + '/meeting-brief';
  const address = (project, record) => routeOf('meeting', project + '|' + record);
  const localDay = (at) => new Intl.DateTimeFormat(undefined,{weekday:'short',day:'numeric',month:'short'}).format(at);
  const questions = {difference:'What separates the work?',impact:'Why does this matter?',tradeoff:'What could limit it?',trial:'What could we try together?',success:'What would settle it?'};
  const stateName = { suggested:'Suggested',confirmed:'Confirmed',dismissed:'Dismissed' };
  const typeName = { overlap:'Overlap',complement:'Complement',tension:'Tension' };
  const sourceKind = {line:'Research line',finding:'Finding',paper:'Paper',claim:'Claim',hypothesis:'Hypothesis',task:'Task',milestone:'Milestone'};
  const sourceFields = {method:'Method',strength:'Strength',limit:'Limitation',maturity:'Maturity'};
  const open = (project, record) => mount.open('meeting',project + '|' + record);
  let reviewedView = null;
  const meetingParents = new Map();

  async function start(project, anchor) {
    const options = await api(base(project)+'/options');
    if (!options.coordinator || options.people.length < 2) {
      openSheet({title:'Meeting brief',anchor,html:'<div class="sheet-form">'+none('info','The project needs two people and a coordinator.')+'</div>'});
      return;
    }
    const now = new Date();
    now.setMinutes(now.getMinutes()-now.getTimezoneOffset());
    const sheet = fbSheet({ title:'Meeting brief', anchor, label:'Create and request brief',
      fields: `<fieldset class="meeting-people"><legend class="vlabel">People</legend>${options.people.map((person) => `<label class="chk-row"><input type="checkbox" name="meetingPerson" value="${esc(person.id)}"${options.organizer===person.id?' checked disabled':''}><span>${esc(person.name)}</span></label>`).join("")}</fieldset>
        <label class="fld"><span class="vlabel">Date and time</span><input class="inp" name="meetingAt" type="datetime-local" value="${esc(now.toISOString().slice(0,16))}" required></label>
        <label class="fld"><span class="vlabel">Prepare with</span><select class="sel" name="meetingCoordinator">${options.coordinators.map((agent)=>`<option value="${esc(agent.id)}">${esc(agent.label)}</option>`).join('')}</select></label>
        <label class="fld"><span class="vlabel">Brief for the coordinator <span class="meta">(optional)</span></span><textarea class="inp" name="meetingBrief" rows="3" maxlength="${esc(options.brief_limit)}" placeholder="What do you want the participants to understand or decide?"></textarea></label>
        <label class="fld"><span class="vlabel">Prompt for the coordinator</span><textarea class="inp" id="meetingPrompt" rows="12" maxlength="${esc(options.prompt_limit)}" data-req required>${esc(options.preparation_prompt)}</textarea></label>
        <div class="meeting-actions"><button class="btn ghost sm" type="button" data-meeting-reset-prompt>Restore comparison preset</button></div>`,
      onGo: async (sheet) => {
        const people = $$('[name="meetingPerson"]:checked',sheet).map((b)=>b.value);
        if(people.length<2) return 'Choose at least two participants.';
        const at = $('[name="meetingAt"]',sheet);
        if(!at.reportValidity()) return 'Choose the date and time.';
        const operatorBrief=$('[name="meetingBrief"]',sheet).value.trim();
        const prompt=$('#meetingPrompt',sheet).value;
        if(!prompt.trim()) return ['Enter a preparation prompt.','meetingPrompt'];
        const coordinator=$('[name="meetingCoordinator"]',sheet).value;
        const submit=$('#fbGo',sheet);
        submit.disabled=true;
        try {
          const r = await api(base(project),'POST',{people,meeting_at:new Date(at.value).getTime(),coordinator,
            preparation_prompt:prompt,...(operatorBrief?{operator_brief:operatorBrief}:{})});
          closeSheet();
          open(project,r.id);
        } finally { submit.disabled=false; }
      }
    });
    $('[data-meeting-reset-prompt]',sheet).onclick=()=>{
      const prompt=$('#meetingPrompt',sheet);
      prompt.value=options.preparation_prompt;
      prompt.dispatchEvent(new Event('input',{bubbles:true}));
      prompt.focus();
    };
  }

  function previous(project, meetings, anchor) {
    const canDelete = mount.me().role === 'admin';
    // One outlined row per meeting, as the schedule's own list: the date, the people under it, then a quiet delete and the
    // chevron. The whole row opens the meeting; it is a list sheet, so it opens centred (a bottom sheet on a phone).
    const item = (m) => {
      const when = localDay(m.meeting_at), who = m.people.join(', ');
      return `<li class="meeting-past-row" data-open-meeting="${esc(m.id)}">${row({title:when,meta:who,cls:'meeting-row',attrs:{'data-open-meeting':m.id}})}` +
        (canDelete ? `<button type="button" class="ibtn meeting-del" data-delete-meeting="${esc(m.id)}" aria-label="${esc('Delete meeting · '+when+(who ? ' · '+who : ''))}" title="Delete meeting">${ic('trash')}</button>` : '') +
        `<span class="meeting-past-chev" aria-hidden="true">${ic('chev','chev')}</span></li>`;
    };
    const list = meetings.length ? `<ul class="meeting-rows meeting-past-list" aria-label="Past meetings">${meetings.map(item).join('')}</ul>` : none('note','No past meetings');
    openSheet({title:'Past meetings',html:list})
      .addEventListener('click',(event)=> {
        const remove = event.target.closest('[data-delete-meeting]');
        if (remove && canDelete) {
          const meeting = meetings.find((m) => m.id === remove.dataset.deleteMeeting);
          if (!meeting) return;
          closeSheet();
          fbSheet({title:'Delete meeting?',anchor,label:'Delete meeting',tone:'bad',
            fields:`<p>${esc(localDay(meeting.meeting_at)+' · '+meeting.people.join(', '))}</p><p class="meta">This deletes the brief and its chat. Tasks and milestones created from it stay.</p>`,
            onGo:async()=>{
              await api(base(project)+'/'+encodeURIComponent(meeting.id),'DELETE');
              closeSheet();
              mount.redraw();
            }});
          return;
        }
        const item = event.target.closest('[data-open-meeting]');
        if(item){closeSheet();open(project,item.dataset.openMeeting);}
      });
  }

  mount.addProjectMenuItem(async ({project}) => {
    if(project.ecosystem) return [];
    return [
      ...(mount.me().role==='admin'?[{label:'New meeting',icon:'note',group:'briefings',fn:(anchor)=>run(()=>start(project.id,anchor))}]:[]),
      {label:'Meeting schedule',icon:'clock',group:'briefings',section:'read',fn:()=>mount.open('meeting-list',project.id)},
    ];
  });
  // The team page's card shows only when the project has a meeting: one upcoming and one past are enough to know. The project menu keeps its entry.
  mount.addProjectOverviewLine(async ({project})=>{
    if(project.ecosystem) return null;
    const {meetings}=await api(base(project.id)+'?limit=1').catch(()=>({meetings:[]}));
    if(!meetings?.length) return null;
    return {label:'Meeting schedule',detail:'Upcoming and past meetings',href:routeOf('meeting-list',project.id)};
  });

  mount.registerScreen('meeting-list',async project=>{
    const {meetings,more}=await api(base(project));
    const past=[],upcoming=[],now=Date.now();
    for(const meeting of meetings) (meeting.status==='held' || meeting.meeting_at<now ? past : upcoming).push(meeting);
    upcoming.sort((a,b)=>a.meeting_at-b.meeting_at);
    past.sort((a,b)=>b.meeting_at-a.meeting_at);
    // A section with no meetings is left out; with none at all, one empty line stands for the page (New meeting stays in the header).
    // Each meeting is one list item: its focus as the title when it has one (else the date and time), then the date and the people.
    const item=m=>`<li>${row({
      title:m.focus||dt(m.meeting_at),meta:[m.focus?dt(m.meeting_at):'',m.people.join(', ')].filter(Boolean).join(' · '),
      href:address(project,m.id),chev:true,cls:'meeting-row'
    })}</li>`;
    const list=(items,label)=>items.length?`<section class="pcard">${overline(label)}<ul class="meeting-rows" aria-label="${esc(label+' meetings')}">${items.map(item).join('')}</ul>${more?.[label.toLowerCase()]?`<p class="meta">Showing the ${label==='Upcoming'?'next':'most recent'} 100 meetings.</p>`:''}</section>`:'';
    return {t:'Meeting schedule',a:mount.me().role==='admin'?'<button class="btn sm pri" id="meetingNew">New meeting</button>':'',
      b:(upcoming.length||past.length?list(upcoming,'Upcoming')+list(past,'Past'):none('clock','No meetings yet'))+(past.length&&mount.me().role==='admin'?'<button type="button" class="btn sm" id="meetingManagePast">Manage past meetings</button>':''),
      after(){
        const add=$('#meetingNew'),manage=$('#meetingManagePast');
        if(add)add.onclick=e=>run(()=>start(project,e.currentTarget));
        if(manage)manage.onclick=e=>previous(project,past,e.currentTarget);
      }};
  },{label:'Meeting schedule',valid:mount.isId,noSection:true,projectRoute:'schedule',parent:project=>['project',project]});

  function itemLink(project, item) {
    if(!item) return '';
    if(item.kind==='task') {
      if(mount.me().role!=='admin') return '';
      return routeOf('task',item.team_id+'|'+item.id);
    }
    return mount.me().role==='admin' ? routeOf('bp',project+'|'+item.key)
      : '#m/p/'+encodeURIComponent(project)+'/item/'+encodeURIComponent(item.key);
  }
  function briefSources(project, references, items) {
    if(!references.length) return '';
    return `<details class="meeting-detail"><summary>Sources</summary><ul>${references.map((id)=>{
      const item=items.get(id), href=itemLink(project,item);
      const title=esc(item.title);
      return `<li>${href?`<a href="${esc(href)}">${title}</a>`:title}</li>`;
    }).join('')}</ul></details>`;
  }

  function researchBrief(project, brief, items, people) {
    const stages={shown:'Results',proposed:'Proposed',open:'Open question',closed:'Closed'};
    const kinds={overlap:'Overlap',complement:'Complement',waiting:'Waiting on input'};
    const marks={recorded:'Recorded',hypothesis:'Hypothesis',missing:'Missing'};
    const sources=(references)=>briefSources(project,references,items);
    const name=(id)=>people.get(id)==='admin' ? brief.programmes.find((programme)=>programme.participant===id)?.display_name ?? people.get(id) : people.get(id);
    const field=(label,...values)=>`<div data-brief-field="${label==='Evidence'?'evidence':label==='Case against'?'objection':'method'}"><dt>${label}</dt><dd>${values.map((value)=>`<p>${esc(value)}</p>`).join('')}</dd></div>`;
    const programmeView=(programme,index)=>`<section class="meeting-programme" data-meeting-person="${index}">
      <header class="meeting-programme-heading"><h3 tabindex="-1">${esc(name(programme.participant))}</h3><p class="meeting-stage">${esc(programme.stage)}</p></header>
      ${programme.lines.map((line)=>`<article class="meeting-brief-line"><header class="meeting-line-heading"><h4>${esc(line.title)}</h4>
        <span class="meeting-evidence-mark" data-brief-state="${line.stage}">${stages[line.stage]}</span></header>
        ${line.question?`<p class="meeting-line-question">${esc(line.question)}</p>`:''}
        <dl>${line.stage==='closed'?field('What happened',line.evidence)+field('What carries over',line.overlap):
          field('Bet',line.bet)+field('Project payoff',line.payoff)+field('What’s new',line.prior,line.addition)+field('Evidence',line.evidence)+
          field('Case against',line.objection)+field('What would disprove it',line.falsifier)+field('How it connects',line.overlap)}</dl>
        ${sources(line.references)}</article>`).join('')}
      <section class="meeting-programme-case"><h4>Case against the programme</h4><p>${esc(programme.objection)}</p>${sources(programme.references)}</section></section>`;
    const programmes=brief.programmes.map(programmeView).join('');
    const chain=brief.chain.length?`<section data-meeting-brief-page="connections" class="meeting-brief-page" hidden>
      <h3 tabindex="-1">How the work fits</h3><ol class="meeting-brief-chain">${brief.chain.map((link,index)=>
      `<li><details data-meeting-fit-link="${index}"><summary><strong>${esc(link.title)}</strong> <span class="meeting-evidence-mark" data-brief-state="${link.kind}">${kinds[link.kind]}</span></summary>
        <p>${esc(link.explanation)}</p>${sources(link.references)}</details></li>`).join('')}</ol></section>`:'';
    const tests=brief.tests.length?`<section><h3>Open questions for the meeting</h3><ol>${brief.tests.map((test)=>`<li>${esc(test)}</li>`).join('')}</ol></section>`:'';
    const cases=brief.cases ?? [];
    const caseViews=cases.map((entry,index)=>`<section data-meeting-brief-page="case-${index}" hidden>
      <button type="button" class="btn ghost sm" data-meeting-brief-jump="cases">Back to cases</button>
      <h3 tabindex="-1">${esc(entry.title)}</h3>${entry.closed?'<p class="meta">Closed</p>':''}
      <p>${esc(entry.question)}</p>
      ${entry.views.length>1?`<nav class="meeting-brief-nav" aria-label="Case views">${entry.views.map((view,i)=>`<button type="button" class="btn sm" data-meeting-case-view="${i}" aria-pressed="${i===0}">${esc(view.label)}</button>`).join('')}</nav>`:''}
      ${entry.views.map((view,i)=>`<div class="meeting-case-view" data-meeting-case-panel="${i}"${i?' hidden':''}>
        ${view.question!==entry.question?`<p>${esc(view.question)}</p>`:''}
        <div class="meeting-programmes">${view.readings.map((reading)=>`<article class="meeting-brief-line">
          <p class="meta">${esc(name(reading.participant))}</p><h4>${esc(reading.title)}</h4>
          ${reading.evidence.map((claim)=>`<div class="meeting-case-claim"><strong class="meeting-evidence-mark" data-brief-state="${claim.mark}">${marks[claim.mark]}</strong><p>${esc(claim.text)}</p>${sources(claim.references)}</div>`).join('')}
        </article>`).join('')}</div>
      </div>`).join('')}
      ${entry.details?`<details class="meeting-detail"><summary>Case details</summary><p>${esc(entry.details)}</p>${sources(entry.references)}</details>`:sources(entry.references)}
      <button type="button" class="btn sm" data-meeting-save-case="${index}" aria-pressed="false">Save for the meeting</button>
    </section>`).join('');
    const actions=['Comparison','People',...(cases.length?['Cases']:[]),...(brief.chain.length?['Connections']:[]),'Takeaway'];
    const directLinks=brief.chain.map((link,index)=>({link,index}));
    const featuredLinks=[...directLinks.filter(({link})=>link.kind==='overlap'),
      ...directLinks.filter(({link})=>link.kind==='complement')].slice(0,2);
    const shortcuts=cases.length || featuredLinks.length?`<div class="meeting-comparison-start">
      ${cases.length?`<section aria-label="Compare on a case"><h3>Compare on a case</h3><div class="meeting-brief-links">${cases.map((entry,index)=>
        `<button class="btn ghost" type="button" data-meeting-brief-jump="case-${index}">${esc(entry.title)}${entry.closed?' · Closed':''}</button>`).join('')}</div></section>`:''}
      ${featuredLinks.length?`<section aria-label="Where the work meets"><h3>Where the work meets</h3><div class="meeting-brief-links">${featuredLinks.map(({link,index})=>
        `<button class="btn ghost" type="button" data-meeting-brief-jump="connections" data-meeting-open-fit="${index}">${esc(link.title)}</button>`).join('')}</div></section>`:''}
    </div>`:'';
    return `<div class="meeting-research-brief" aria-label="Research brief">
      <nav class="meeting-brief-nav" aria-label="Meeting brief">${actions.map((action,index)=>`<button type="button" class="btn sm" data-meeting-brief-jump="${action.toLowerCase()}"${index===0?' aria-current="page"':''}>${action}</button>`).join('')}</nav>
      <div data-meeting-brief-page="comparison" class="meeting-brief-page">
        ${shortcuts}<div class="meeting-programmes">${programmes}</div>${tests}
      </div>
      <section data-meeting-brief-page="people" class="meeting-brief-page" hidden>
        <h3 tabindex="-1">People</h3><nav class="meeting-brief-nav" aria-label="Choose researchers">
          <button type="button" class="btn sm" data-meeting-person-filter="all" aria-pressed="true">Everyone</button>
          ${brief.programmes.map((programme,index)=>`<button type="button" class="btn sm" data-meeting-person-filter="${index}" aria-pressed="false">${esc(name(programme.participant))}</button>`).join('')}
        </nav><div class="meeting-programmes">${programmes}</div>
      </section>
      ${cases.length?`<section data-meeting-brief-page="cases" class="meeting-brief-page" hidden>
        <h3 tabindex="-1">Cases</h3><div class="meeting-case-list">${cases.map((entry,index)=>`<article class="meeting-brief-line"><h4><button type="button" class="btn ghost" data-meeting-brief-jump="case-${index}">${esc(entry.title)}</button></h4>${entry.closed?'<p class="meta">Closed</p>':''}<p>${esc(entry.question)}</p></article>`).join('')}</div>
      </section>${caseViews}`:''}${chain}
      <section data-meeting-brief-page="takeaway" class="meeting-brief-page" hidden>
        <h3 tabindex="-1">Takeaway</h3><div data-meeting-saved hidden><h4>Saved cases</h4><ul>${cases.map((entry,index)=>`<li data-meeting-saved-case="${index}" hidden><button type="button" class="btn ghost" data-meeting-brief-jump="case-${index}">${esc(entry.title)}</button></li>`).join('')}</ul></div>${tests}
        <label class="fld"><span class="vlabel">My meeting notes</span><textarea class="inp" rows="5" data-meeting-notes></textarea></label>
        <div><button type="button" class="btn sm" data-meeting-export-takeaway>Export takeaway</button></div>
      </section>
    </div>`;
  }
  function activateResearchBrief(root, key, {cases=[],tests}) {
    const area=$('.meeting-research-brief',root);
    if(!area) return;
    const pages=$$('[data-meeting-brief-page]',area);
    const toolbar=$('[aria-label="Meeting brief"]',area);
    const notes=$('[data-meeting-notes]',area);
    const noteKey='meeting-takeaway:'+key;
    let saved={notes:'',cases:[]};
    try {
      const value=JSON.parse(localStorage.getItem(noteKey));
      if(typeof value?.notes==='string' && Array.isArray(value.cases)) saved=value;
    } catch { /* private browsing may deny storage */ }
    notes.value=saved.notes;
    const persist=()=>{try {localStorage.setItem(noteKey,JSON.stringify(saved));} catch { /* changes still work during this visit */ }};
    notes.addEventListener('input',()=>{saved.notes=notes.value;persist();});
    $('[data-meeting-export-takeaway]',area).onclick=()=>{
      const selected=cases.filter(({title})=>saved.cases.includes(title));
      const text=['# Meeting takeaway',...[
        ['Saved cases',selected.map(({title,question})=>'- '+title+' — '+question).join('\n')],
        ['Open questions for the meeting',tests.map((test,index)=>(index+1)+'. '+test).join('\n')],
        ['My meeting notes',saved.notes.trim()],
      ].filter(([,content])=>content).map(([heading,content])=>'## '+heading+'\n\n'+content)].join('\n\n')+'\n';
      const link=document.createElement('a');
      link.href=URL.createObjectURL(new Blob([text],{type:'text/markdown;charset=utf-8'}));
      link.download='meeting-takeaway.md';
      link.click();
      setTimeout(()=>URL.revokeObjectURL(link.href),1000);
    };
    const updateSaved=()=>{
      $$('[data-meeting-save-case]',area).forEach((button)=>{
        const selected=saved.cases.includes(cases[Number(button.dataset.meetingSaveCase)].title);
        button.setAttribute('aria-pressed',String(selected));
        button.textContent=selected?'Remove from takeaway':'Save for the meeting';
      });
      const rows=$$('[data-meeting-saved-case]',area);
      rows.forEach((entry)=>{entry.hidden=!saved.cases.includes(cases[Number(entry.dataset.meetingSavedCase)].title);});
      $('[data-meeting-saved]',area).hidden=rows.every((entry)=>entry.hidden);
    };
    updateSaved();
    area.addEventListener('click',(event)=>{
      const jump=event.target.closest('[data-meeting-brief-jump]');
      if(jump) {
        const target=jump.dataset.meetingBriefJump;
        pages.forEach((page)=>{page.hidden=page.dataset.meetingBriefPage!==target;});
        $$('button',toolbar).forEach((button)=>{
          if(button.dataset.meetingBriefJump===(target.startsWith('case-')?'cases':target)) button.setAttribute('aria-current','page');
          else button.removeAttribute('aria-current');
        });
        const page=pages.find((entry)=>entry.dataset.meetingBriefPage===target);
        const fit=jump.dataset.meetingOpenFit===undefined?null:$('[data-meeting-fit-link="'+jump.dataset.meetingOpenFit+'"]',page);
        if(fit) fit.open=true;
        const focus=fit?$('summary',fit):$('h3',page);
        focus?.focus({preventScroll:true});
        toolbar.scrollIntoView({block:'nearest'});
        return;
      }
      const filter=event.target.closest('[data-meeting-person-filter]');
      if(filter) {
        const page=filter.closest('[data-meeting-brief-page]');
        const chosen=filter.dataset.meetingPersonFilter;
        $$('[data-meeting-person]',page).forEach((entry)=>{entry.hidden=chosen!=='all' && entry.dataset.meetingPerson!==chosen;});
        $$('[data-meeting-person-filter]',page).forEach((button)=>button.setAttribute('aria-pressed',String(button===filter)));
        return;
      }
      const view=event.target.closest('[data-meeting-case-view]');
      if(view) {
        const page=view.closest('[data-meeting-brief-page]');
        $$('[data-meeting-case-panel]',page).forEach((entry)=>{entry.hidden=entry.dataset.meetingCasePanel!==view.dataset.meetingCaseView;});
        $$('[data-meeting-case-view]',page).forEach((button)=>button.setAttribute('aria-pressed',String(button===view)));
        return;
      }
      const save=event.target.closest('[data-meeting-save-case]');
      if(save) {
        const title=cases[Number(save.dataset.meetingSaveCase)].title;
        saved.cases=saved.cases.includes(title)?saved.cases.filter((entry)=>entry!==title):[...saved.cases,title];
        updateSaved();
        persist();
      }
    });
  }
  const branches = [
    { id:'evidence', label:'Evidence', fields:['difference','impact'] },
    { id:'critique', label:'Critique', fields:['tradeoff'] },
    { id:'test', label:'Decision & test', fields:['decision','trial','success'] },
  ];
  const graphPageSize = 4;
  const sourceName = (item,participants) => participants.get(item.owner_id) || item.team_name || 'Project source';

  function sourceNode(project, item, participants, evidence, showEvidence) {
    const href=itemLink(project,item);
    const name=sourceName(item,participants);
    const label=[sourceKind[item.kind] || 'Project item',item.key,item.team_name!==name && item.team_name].filter(Boolean).join(' · ');
    const title=href
      ? `<a class="meeting-source-link" href="${esc(href)}" title="${esc(item.title)}">${esc(item.title)}</a>`
      : `<strong class="meeting-source-link" title="${esc(item.title)}">${esc(item.title)}</strong>`;
    const details=evidence && Object.entries({...sourceFields,status:'Source status'}).map(([key,heading])=>
      evidence[key]?`<div><dt>${heading}</dt><dd>${esc(evidence[key])}</dd></div>`:'').join('');
    return `<div class="meeting-source">
      <span class="meeting-source-name">${esc(name)}</span>${title}
      ${label?`<span class="meeting-source-meta">${esc(label)}</span>`:''}
      ${details?`<dl class="meeting-source-evidence" data-meeting-source-evidence${showEvidence?'':' hidden'}>${details}</dl>`:''}
    </div>`;
  }

  function relationLabel(pair, a, b) {
    if (pair.direction==='a_to_b') return a.title+' supports '+b.title;
    if (pair.direction==='b_to_a') return b.title+' supports '+a.title;
    return typeName[pair.relation]+' between '+a.title+' and '+b.title;
  }

  function comparisonList(pairs, items, participants) {
    return `<div class="meeting-comparison-list">${pairs.map((pair,index)=>{
      const a=items.get(pair.item_a), b=items.get(pair.item_b);
      const names=[sourceName(a,participants),sourceName(b,participants)];
      return `<button type="button" class="meeting-comparison-item" data-meeting-edge="${index}" data-relation="${esc(pair.relation)}">
        <span class="meeting-comparison-meta"><span class="meeting-comparison-kind">${esc(typeName[pair.relation])}</span>
        <span class="meta">${esc([...new Set(names)].sort().join(' · '))}</span></span>
        <span class="meeting-comparison-sentence">${esc(pair.sentence)}</span>
        <span class="meeting-comparison-chevron" aria-hidden="true">${ic('chev')}</span>
      </button>`;
    }).join('')}</div>`;
  }

  function trace(project, pair, items, participants, selected) {
    const a=items.get(pair.item_a), b=items.get(pair.item_b), comparison=pair.comparison;
    const relation=typeName[pair.relation]+(pair.direction==='a_to_b'?' →':pair.direction==='b_to_a'?' ←':'');
    const links=(comparison?.references || []).map((id)=>items.get(id)).filter(Boolean).map((item)=>{
      const href=itemLink(project,item);
      return `<li>${href?`<a href="${esc(href)}">${esc(item.title)}</a>`:esc(item.title)}</li>`;
    }).join('');
    const evidence=(item,side)=>{
      if(!comparison) return null;
      const fields=Object.fromEntries(Object.keys(sourceFields).map((key)=>[key,comparison['source_'+side+'_'+key]]));
      return {...fields,status:!fields.maturity && item.status?.replaceAll('_',' ')};
    };
    return `<article class="meeting-trace">
      <button type="button" class="btn sm meeting-network-back" data-meeting-network-back>← All connections</button>
      <div class="meeting-trace-pair" role="group" aria-label="${esc(relationLabel(pair,a,b))}">
        ${sourceNode(project,a,participants,evidence(a,'a'),selected==='evidence')}
        <span class="meeting-trace-edge" data-relation="${esc(pair.relation)}"><span>${esc(relation)}</span></span>
        ${sourceNode(project,b,participants,evidence(b,'b'),selected==='evidence')}
      </div>
      <h4 class="meeting-takeaway" tabindex="-1" data-meeting-takeaway>${esc(pair.sentence)}</h4>
      ${comparison?`<div class="meeting-branches" role="group" aria-label="Branches of the connection">
        ${branches.map(({id,label})=>`<button type="button" class="meeting-branch" data-meeting-branch="${id}" aria-controls="meeting-branch-${id}" aria-expanded="${id===selected}">${esc(label)}</button>`).join('')}
      </div>
      ${branches.map(({id,label,fields})=>`<section class="meeting-branch-detail" id="meeting-branch-${id}" aria-label="${esc(label)}"${id!==selected?' hidden':''}>
        <dl>${fields.filter((key)=>comparison[key]).map((key)=>`<div${key==='decision'?' class="meeting-decision"':''}><dt>${esc(questions[key] || 'Recommended decision')}</dt><dd>${esc(comparison[key])}</dd></div>`).join('')}</dl>
        ${id==='evidence'&&links?`<ul class="meeting-references" aria-label="Additional sources">${links}</ul>`:''}
      </section>`).join('')}`:'<p class="meta">The full comparison is awaiting preparation.</p>'}
      ${pair.state==='suggested'? `<div class="meeting-actions meeting-edit"><button type="button" class="btn sm pri" data-meeting-pair="${esc(pair.id)}|confirm">Confirm comparison</button></div>`:''}
      <section class="meeting-review meeting-edit" aria-label="Review">
        ${overline('Review · ' + stateName[pair.state])}
        ${pair.reviewed_by?`<p class="meta">${esc(pair.reviewed_by)} · ${esc(dt(pair.reviewed_at))}</p>`:''}
        <div class="meeting-actions">
          <button type="button" class="btn sm" data-meeting-pair="${esc(pair.id)}|change">Change type</button>
          <button type="button" class="btn sm" data-meeting-pair="${esc(pair.id)}|dismiss">Dismiss</button>
        </div>
      </section>
    </article>`;
  }

  function prepareComparison(endpoint, anchor, sources, participants, items, refresh) {
    const sourceOptions = sources.map((item)=>`<option value="${esc(item.id)}">${esc(participants.get(item.owner_id)+' · '+(item.key?item.key+' · ':'')+item.title)}</option>`).join('');
    const field = (name,label,required=true) => `<label class="fld"><span class="vlabel">${esc(label)}</span><textarea class="inp" name="${name}" rows="2" maxlength="500"${required?' required':''}></textarea></label>`;
    const sideFields = Object.entries({a:'First source',b:'Second source'}).flatMap(([side,label])=>
      Object.entries(sourceFields).map(([key,heading])=>['source_'+side+'_'+key,label+' · '+heading]));
    fbSheet({title:'Add comparison',anchor,label:'Save',
      fields:`<label class="fld"><span class="vlabel">First source</span><select class="sel" name="sourceA" required><option value="">Choose a source</option>${sourceOptions}</select></label>
        <label class="fld"><span class="vlabel">Second source</span><select class="sel" name="sourceB" required><option value="">Choose a source</option>${sourceOptions}</select></label>
        <label class="fld"><span class="vlabel">Relationship</span><select class="sel" name="relation"><option value="overlap">Overlap</option><option value="a_to_b">First supports second</option><option value="b_to_a">Second supports first</option><option value="tension">Tension</option></select></label>
        ${field('sentence','Takeaway')}
        <details class="meeting-detail"><summary>Methods, strengths, limitations and maturity (optional)</summary>
          ${sideFields.map(([name,label])=>field(name,label,false)).join('')}
        </details>
        ${Object.entries(questions).map(([name,label])=>field(name,label)).join('')}
        ${field('decision','Recommended decision and when to reconsider (optional)',false)}
        <label class="fld"><span class="vlabel">Supporting Blueprint references (optional)</span><input class="inp" name="meetingReferences" placeholder="L10, PAP-3/C11" maxlength="400"></label>`,
      onGo:async(sheet)=>{
        const value = (name)=> $('[name="'+name+'"]',sheet).value.trim();
        const a = sources.find((item)=>item.id===value('sourceA')), b = sources.find((item)=>item.id===value('sourceB'));
        if (!a || !b || a.owner_id===b.owner_id) return 'Choose sources from two different participants.';
        const choice=value('relation'), complement=choice==='a_to_b'||choice==='b_to_a';
        const comparison=Object.fromEntries(Object.keys(questions).map((name)=>[name,value(name)]));
        const sentence=value('sentence');
        if (!sentence || Object.values(comparison).some((answer)=>!answer)) return 'Fill in the takeaway and each comparison question.';
        for(const [key] of sideFields) {
          const method=value(key);
          if(method) comparison[key]=method;
        }
        const decision=value('decision');
        if(decision) comparison.decision=decision;
        const refs=[...new Set(value('meetingReferences').split(',').map((ref)=>ref.trim().toLowerCase()).filter(Boolean))];
        if(refs.length>8) return 'Choose at most eight supporting references.';
        const linked=refs.map((ref)=>items.find((item)=>item.key?.toLowerCase()===ref));
        if(linked.some((item)=>!item)) return 'Choose references available in this project.';
        if(linked.length) comparison.references=linked.map((item)=>item.id);
        await api(endpoint+'/connections','POST',{ item_a:a.id,item_b:b.id,relation:complement?'complement':choice,...(complement?{direction:choice}:{}),sentence,comparison });
        closeSheet();refresh();
      },
    });
  }
  function step(project, meeting, step, review) {
    const subtitle=[step.owner_name, step.target_at && localDay(step.target_at),stateName[step.state],step.task_status?.replaceAll('_',' ')].filter(Boolean).join(' · ');
    const href=step.task_id&&mount.me().role==='admin'&&meeting.team_id?routeOf('task',meeting.team_id+'|'+step.task_id):'';
    return row({title:step.title,meta:subtitle,href,trail:review&&step.state==='suggested'
      ? `<span class="meeting-edit meeting-actions">${mount.me().role==='admin'?`<button type="button" class="btn sm" data-meeting-step="${esc(step.id)}|confirm">Confirm</button>`:''}<button type="button" class="btn sm" data-meeting-step="${esc(step.id)}|dismiss">Dismiss</button></span>` : '',chev:!!href});
  }

  async function render(arg) {
    const [project,meeting]=arg.split('|');
    const endpoint=base(project)+'/'+encodeURIComponent(meeting);
    const result=await api(endpoint);
    if(result.meeting.team_id) meetingParents.set(String(arg),result.meeting.team_id);
    const {items,people,previous,connections,steps,research_brief:brief}=result, byId=new Map(items.map((item)=>[item.id,item]));
    const participants=new Map(people.map((who)=>[who.id,who.name]));
    const sources=items.filter((item)=>participants.has(item.owner_id));
    const canCompare=new Set(sources.map((item)=>item.owner_id)).size>1;
    const active=connections.filter((entry)=>entry.state!=='dismissed' && byId.has(entry.item_a) && byId.has(entry.item_b));
    const pairs=[...active.filter((entry)=>entry.comparison),...active.filter((entry)=>!entry.comparison)];
    const suggested=pairs.filter((entry)=>entry.state==='suggested').length;
    const restored=reviewedView?.arg===arg?reviewedView:null;
    reviewedView=null;
    let page=Math.min(restored?.page ?? 0,Math.max(0,Math.ceil(pairs.length/graphPageSize)-1));
    let traced=pairs.find((pair)=>pair.id===restored?.id) || null;
    let branch=restored?.branch || 'evidence';
    const graphView=()=>{
      if(traced) return trace(project,traced,byId,participants,branch);
      const offset=page*graphPageSize;
      return comparisonList(pairs.slice(offset,offset+graphPageSize),byId,participants)
        +(pairs.length>graphPageSize?`<div class="meeting-network-pages" aria-label="Connection pages">
          <button class="btn sm" type="button" data-meeting-network-page="-1"${page===0?' disabled':''}>Previous</button>
          <span class="meta">${offset+1}–${Math.min(offset+graphPageSize,pairs.length)} of ${pairs.length}</span>
          <button class="btn sm" type="button" data-meeting-network-page="1"${offset+graphPageSize>=pairs.length?' disabled':''}>Next</button>
        </div>`:'');
    };
    const operator=mount.me().role==='admin';
    const refresh=()=>mount.redraw();
    const status=(board)=>{
      if(board.preparation_blocked) return board.preparation_blocked;
      const who=board.coordinator?.label;
      if(!who) return 'The assigned coordinator is unavailable.';
      if(board.preparation==='chat_in_use') return who+' did not start the brief because their chat was in use.';
      if(board.preparation==='failed') return 'The request could not reach '+who+'.';
      if(board.preparation==='unconfirmed') return 'Delivery to '+who+' could not be confirmed.';
      if(board.preparation==='picked_up') return who+' received the request.';
      return 'Request queued for '+who+'.';
    };
    const prompt=operator && result.preparation_prompt ? `<div class="meeting-prompt meeting-edit">
      ${result.operator_brief?`<p><strong>What you asked for</strong><br>${esc(result.operator_brief)}</p>`:''}
      <label class="fld"><span class="vlabel">Prompt for the coordinator</span><textarea class="inp" rows="12" readonly spellcheck="false">${esc(result.preparation_prompt)}</textarea></label>
    </div>`:'';
    return {
      t:'Meeting brief', dbar:{title:'Meeting brief'},
      b:`<div class="meeting-board" data-meeting-board>
        <header class="meeting-heading"><p><strong>${esc(localDay(result.meeting.meeting_at))}</strong><span class="meta">${esc(people.map((person)=>person.name).join(', '))}</span></p>
          ${suggested?`<button type="button" class="btn sm meeting-edit" data-meeting-review-links>Review ${suggested} ${suggested===1?'suggestion':'suggestions'}</button>`:''}
          ${pairs.length || brief?'<button type="button" class="btn sm" data-meeting-present aria-pressed="false">Present</button>':''}
        </header>
        <div class="meeting-layout"><div class="meeting-agenda">
        ${brief?researchBrief(project,brief,byId,participants):''}
        ${!brief?`<section class="pcard" aria-label="Brief request">
          <h3>${esc(result.meeting.focus || 'Brief request')}</h3>
          <p class="meta" data-meeting-prepare-status role="status">${esc(status(result))}</p>
          ${prompt}
          <div class="meeting-actions meeting-edit"><button class="btn sm" type="button" data-meeting-open-brief hidden>Open prepared brief</button>
          ${operator?`<button class="btn sm" type="button" data-meeting-request${result.coordinator && !result.preparation_blocked?'':' hidden'}>Send request again</button>`:''}</div>
        </section>`:prompt?`<details class="meeting-detail meeting-edit"><summary>Prompt used for the brief</summary>${prompt}</details>`:''}
        ${pairs.length || (brief && operator && canCompare)?`<section class="pcard" aria-label="Work comparison">
          <h3 tabindex="-1" data-meeting-review-heading>Evidence comparisons</h3>
          ${pairs.length?`<div data-meeting-network>${graphView()}</div>`:''}
          ${operator && canCompare?'<div class="meeting-actions meeting-edit"><button class="btn sm" type="button" data-meeting-compare>Add comparison</button></div>':''}
        </section>`:''}
        ${steps.length ? `<section class="pcard" aria-label="How we move forward">${overline('How we move forward')}
          ${steps.map((entry)=>step(project,result.meeting,entry,true)).join('')}
        </section>` : ''}
        ${previous?`<p class="meeting-edit meeting-prev"><a class="btn sm" href="${esc(address(project,previous.id))}">Open previous meeting · ${esc(localDay(previous.meeting_at))}</a></p>`:''}
        </div>
        ${brief?`<details class="meeting-edit meeting-chat-panel meeting-detail" aria-label="Meeting chat">
          <summary>Chat</summary>
          <button type="button" class="btn sm ic" aria-label="Refresh chat" title="Refresh chat" data-meeting-reload>${ic('rot')}</button>
          <div class="meeting-chat" data-meeting-chat aria-live="polite"></div>
          <form class="meeting-message" data-meeting-message>
            <textarea class="inp" name="meetingText" aria-label="Message" required maxlength="4000" placeholder="Write a message or mention @coordinator"></textarea>
            <div class="meeting-actions"><button type="submit" class="btn sm">Send</button></div>
          </form>
        </details>`:''}
        </div>
      </div>`,
      after() {
        const root = $('[data-meeting-board]');
        if(brief) activateResearchBrief(root,JSON.stringify([mount.me().id ?? mount.me().username ?? '',project,result.meeting.id]),brief);
        const chat = $('[data-meeting-chat]',root);
        const statusLine=$('[data-meeting-prepare-status]',root);
        const openBrief=$('[data-meeting-open-brief]',root);
        const requestBrief=$('[data-meeting-request]',root);
        let checkingBrief=false;
        const checkBrief=async()=>{
          if(checkingBrief || !openBrief.hidden) return;
          checkingBrief=true;
          try {
            const board=await api(endpoint+'/prepare');
            if(!root.isConnected) return;
            statusLine.textContent=board.brief_ready?'The brief is ready.':status(board);
            if(board.brief_ready) {
              openBrief.hidden=false;
              if(requestBrief) {
                if(document.activeElement===requestBrief) openBrief.focus();
                requestBrief.hidden=true;
              }
            } else if(requestBrief) requestBrief.hidden=!!board.preparation_blocked || !board.coordinator;
          } finally { checkingBrief=false; }
        };
        if(statusLine) {
          openBrief.onclick=refresh;
          const timer=setInterval(()=>{
            if(!root.isConnected || !openBrief.hidden) clearInterval(timer);
            else if(!document.hidden) checkBrief().catch(()=>{});
          },7000);
        }
        const addComparison=$('[data-meeting-compare]',root);
        if(addComparison) addComparison.onclick=(event)=>prepareComparison(endpoint,event.currentTarget,sources,participants,items,refresh);
        if(requestBrief) requestBrief.onclick=()=>run(async()=>{
          requestBrief.disabled=true;
          try {
            await api(endpoint+'/prepare','POST',{});
            await checkBrief();
          } finally { requestBrief.disabled=false; }
        });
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
        const chatPanel=$('.meeting-chat-panel',root);
        if(chatPanel) {
          chatPanel.addEventListener('toggle',()=>{if(chatPanel.open) run(chatRead);});
          const timer=setInterval(()=>{if(!root.isConnected) clearInterval(timer); else if(chatPanel.open && !document.hidden) chatRead().catch(()=>{});},7000);
          $('[data-meeting-reload]',root).onclick=()=>run(chatRead);
        }
        const presentButton = $('[data-meeting-present]',root);
        if(presentButton) presentButton.onclick=(e)=>{
          const on=root.classList.toggle('meeting-present');
          e.currentTarget.textContent=on?'Exit present':'Present';
          e.currentTarget.setAttribute('aria-pressed',String(on));
        };
        let pendingMessage=null;
        if(chatPanel) $('[data-meeting-message]',root).onsubmit=(e)=>{
          e.preventDefault();
          const form=e.currentTarget,input=form.elements.meetingText, text=input.value.trim(), submit=form.querySelector('[type=submit]');
          if(!text||submit.disabled) return;
          run(async ()=>{
            submit.disabled=true;
            const draft=input.value;
            if(pendingMessage?.text!==text) pendingMessage={text,client_id:Array.from(crypto.getRandomValues(new Uint8Array(16)),(byte)=>byte.toString(16).padStart(2,'0')).join('')};
            try {
              await api(endpoint+'/chat','POST',pendingMessage);
              pendingMessage=null;
              if(input.value===draft) input.value='';
              await chatRead();
            }
            finally{submit.disabled=false;}
          });
        };
        const reviewPair=(button)=>{
          const [id,action]=button.dataset.meetingPair.split('|');
          const save=(value)=>api(endpoint+'/connections/'+encodeURIComponent(id),'PUT',value);
          const redrawAfterReview=()=>{
            reviewedView={arg,id,page,branch};
            refresh();
          };
          if(action!=='change') return run(async()=>{await save({action});redrawAfterReview();});
          const old=connections.find((item)=>item.id===id);
          fbSheet({title:'Change the connection type',anchor:button,label:'Save',
            fields:`<label class="fld"><span class="vlabel">Type</span><select class="sel" name="relation">${Object.entries(typeName).map(([key,word])=>`<option value="${key}"${key===old.relation?' selected':''}>${word}</option>`).join('')}</select></label>
              <label class="fld"><span class="vlabel">Direction for a complement</span><select class="sel" name="direction"><option value="a_to_b">First source → second</option><option value="b_to_a"${old.direction==='b_to_a'?' selected':''}>Second source → first</option></select></label>`,
            onGo:async(sheet)=>{
              const relation=$('[name=relation]',sheet).value;
              await save({action,relation,...(relation==='complement'?{direction:$('[name=direction]',sheet).value}:{})});
              closeSheet();redrawAfterReview();
            }});
        };
        const graph=$('[data-meeting-network]',root);
        const reviewLinks=$('[data-meeting-review-links]',root);
        if(reviewLinks) reviewLinks.onclick=()=>{
          const heading=$('[data-meeting-review-heading]',root);
          heading.focus({preventScroll:true});
          heading.scrollIntoView({block:'center'});
        };
        if(graph) {
          const show=(focus)=>{
            graph.innerHTML=graphView();
            $(focus,graph)?.focus();
          };
          const returnToNetwork=()=>{
            const index=pairs.indexOf(traced)%graphPageSize;
            traced=null;
            show('[data-meeting-edge="'+index+'"]');
          };
          graph.addEventListener('click',(event)=>{
            const edge=event.target.closest('[data-meeting-edge]');
            if(edge) {
              traced=pairs[page*graphPageSize+Number(edge.dataset.meetingEdge)];
              branch='evidence';
              show('[data-meeting-takeaway]');
              return;
            }
            if(event.target.closest('[data-meeting-network-back]')) return returnToNetwork();
            const paging=event.target.closest('[data-meeting-network-page]');
            if(paging) {
              page+=Number(paging.dataset.meetingNetworkPage);
              show('[data-meeting-edge="0"]');
              return;
            }
            const detail=event.target.closest('[data-meeting-branch]');
            if(detail) {
              branch=detail.dataset.meetingBranch;
              $$('[data-meeting-branch]',graph).forEach((node)=>{
                const selected=node.dataset.meetingBranch===branch;
                node.setAttribute('aria-expanded',String(selected));
                $('#'+node.getAttribute('aria-controls'),graph).hidden=!selected;
              });
              $$('[data-meeting-source-evidence]',graph).forEach((node)=>node.hidden=branch!=='evidence');
              return;
            }
            const review=event.target.closest('[data-meeting-pair]');
            if(review) reviewPair(review);
          });
          graph.addEventListener('keydown',(event)=>{
            if(event.key==='Escape'&&traced&&!event.defaultPrevented) {
              event.preventDefault();
              event.stopPropagation();
              returnToNetwork();
            }
          });
          if(restored) $(traced?'[data-meeting-takeaway]':'[data-meeting-edge="0"]',graph)?.focus();
        } else if(restored) {
          addComparison?.focus();
        }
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
    parent:(arg)=>{const team=meetingParents.get(String(arg));return team?['team',team]:['home',''];}});
}
